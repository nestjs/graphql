import { posix } from 'path';
import * as ts from 'typescript';
import {
  ArgsType,
  Field,
  HideField,
  InputType,
  InterfaceType,
  ObjectType,
} from '../../decorators/index.js';
import { NullableList } from '../../interfaces/base-type-options.interface.js';
import { PluginOptions } from '../merge-options.js';
import { METADATA_FACTORY_NAME } from '../plugin-constants.js';
import { pluginDebugLogger } from '../plugin-debug-logger.js';
import {
  createImportEquals,
  createNamespaceImport,
  getAliasedDecoratorName,
  getDecoratorName,
  getDecoratorNamesInFile,
  getDecorators,
  getJSDocDescription,
  getJsDocDeprecation,
  getModifiers,
  hasDecorators,
  hasFlag,
  hasModifiers,
  isNull,
  isUndefined,
  safelyMergeObjects,
  serializePrimitiveObjectToAst,
  updateDecoratorArguments,
} from '../utils/ast-utils.js';
import {
  convertPath,
  getOutputExtension,
  getTypeReferenceAsString,
  hasNullableItems,
  resolvesToNull,
} from '../utils/plugin-utils.js';
import { typeReferenceToIdentifier } from '../utils/type-reference-to-identifier.util.js';

const CLASS_DECORATORS = [
  ObjectType.name,
  InterfaceType.name,
  InputType.name,
  ArgsType.name,
];

type ClassMetadata = Record<string, ts.ObjectLiteralExpression>;

export class ModelClassVisitor {
  private importsToAdd: Set<string>;
  private hoistedTypeImports: Map<string, string>;
  private readonly _typeImports: Record<string, string> = {};
  private readonly _collectedMetadata: Record<string, ClassMetadata> = {};
  private readonly _fileOutputExtensions: Record<string, string> = {};

  get typeImports() {
    return this._typeImports;
  }

  get collectedMetadata(): Array<
    [ts.CallExpression, Record<string, ClassMetadata>]
  > {
    const metadataWithImports = [];
    Object.keys(this._collectedMetadata).forEach((filePath) => {
      const metadata = this._collectedMetadata[filePath];
      const path = filePath.replace(
        /\.[jt]s$/,
        this._fileOutputExtensions[filePath] ?? '',
      );
      const importExpr = ts.factory.createCallExpression(
        ts.factory.createToken(ts.SyntaxKind.ImportKeyword) as ts.Expression,
        undefined,
        [ts.factory.createStringLiteral(path)],
      );
      metadataWithImports.push([importExpr, metadata]);
    });
    return metadataWithImports;
  }

  visit(
    sourceFile: ts.SourceFile,
    ctx: ts.TransformationContext,
    program: ts.Program,
    pluginOptions: PluginOptions,
  ) {
    this.importsToAdd = new Set<string>();
    this.hoistedTypeImports = new Map<string, string>();

    const typeChecker = program.getTypeChecker();
    const factory = ctx.factory;

    const visitNode = (node: ts.Node): ts.Node => {
      const decorators = getDecorators(node);
      if (
        ts.isClassDeclaration(node) &&
        hasDecorators(decorators, CLASS_DECORATORS)
      ) {
        const hasExportModifier = node.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        );
        const exportStatementName =
          pluginOptions.readonly && !hasExportModifier
            ? this.getExportStatementName(node, sourceFile, typeChecker)
            : undefined;
        const isExported = hasExportModifier || !!exportStatementName;
        if (pluginOptions.readonly && !isExported) {
          if (pluginOptions.debug) {
            pluginDebugLogger.debug(
              `Skipping class "${node.name.getText()}" because it's not exported.`,
            );
          }
          return;
        }
        const [members, amendedMetadata] = this.amendFieldsDecorators(
          factory,
          node.members,
          pluginOptions,
          sourceFile.fileName,
          typeChecker,
        );

        const metadata = this.collectMetadataFromClassMembers(
          factory,
          members,
          pluginOptions,
          sourceFile,
          typeChecker,
        );

        if (!pluginOptions.readonly) {
          return this.updateClassDeclaration(
            factory,
            node,
            members,
            metadata,
            pluginOptions,
            typeChecker,
          );
        } else {
          const filePath = this.normalizeImportPath(
            pluginOptions.pathToSource,
            sourceFile.fileName,
          );
          if (!this._collectedMetadata[filePath]) {
            this._collectedMetadata[filePath] = {};
          }
          this._fileOutputExtensions[filePath] = pluginOptions.esmCompatible
            ? getOutputExtension(sourceFile.fileName)
            : '';
          // `MetadataLoader` applies the entry to the module export of this name.
          const attributeKey = exportStatementName ?? node.name.getText();
          this._collectedMetadata[filePath][attributeKey] = safelyMergeObjects(
            factory,
            metadata,
            amendedMetadata,
          );
          return;
        }
      } else if (ts.isSourceFile(node) && !pluginOptions.readonly) {
        const visitedNode = ts.visitEachChild(node, visitNode, ctx);

        const importStatements: ts.Statement[] = this.createEagerImports(
          factory,
          pluginOptions,
        );

        const existingStatements = Array.from(visitedNode.statements);
        return factory.updateSourceFile(visitedNode, [
          ...importStatements,
          ...existingStatements,
        ]);
      }
      if (pluginOptions.readonly) {
        ts.forEachChild(node, visitNode);
      } else {
        return ts.visitEachChild(node, visitNode, ctx);
      }
    };
    return ts.visitNode(sourceFile, visitNode);
  }

  /**
   * Returns the name a class without the `export` modifier is exported under
   * by an export statement (`export { A }`, `export { A as B }`,
   * `export default A`), or `undefined` when the module does not export it.
   * A default export is named after the class, which is how `MetadataLoader`
   * finds it.
   */
  private getExportStatementName(
    node: ts.ClassDeclaration,
    sourceFile: ts.SourceFile,
    typeChecker: ts.TypeChecker,
  ): string | undefined {
    const moduleSymbol = typeChecker.getSymbolAtLocation(sourceFile);
    const classSymbol = node.name && typeChecker.getSymbolAtLocation(node.name);
    if (!moduleSymbol || !classSymbol) {
      return undefined;
    }
    const exportNames = typeChecker
      .getExportsOfModule(moduleSymbol)
      .filter(
        (symbol) =>
          (symbol.flags & ts.SymbolFlags.Alias
            ? typeChecker.getAliasedSymbol(symbol)
            : symbol) === classSymbol,
      )
      .map((symbol) => symbol.name);
    if (exportNames.length === 0) {
      return undefined;
    }
    return exportNames.find((name) => name !== 'default') ?? node.name.text;
  }

  private addDescriptionToClassDecorators(
    f: ts.NodeFactory,
    node: ts.ClassDeclaration,
    typeChecker: ts.TypeChecker,
  ) {
    const description = getJSDocDescription(node);
    const decorators = getDecorators(node);
    if (!description) {
      return decorators;
    }

    // get one of allowed decorators from list
    return decorators.map((decorator) => {
      if (!CLASS_DECORATORS.includes(getDecoratorName(decorator))) {
        return decorator;
      }

      const decoratorExpression = decorator.expression as ts.CallExpression;
      const objectLiteralExpression = serializePrimitiveObjectToAst(f, {
        description,
      });

      let newArgumentsArray: ts.Expression[] = [];

      if (decoratorExpression.arguments.length === 0) {
        newArgumentsArray = [objectLiteralExpression];
      } else if (
        decoratorExpression.arguments.length === 1 &&
        this.isTypeNameArgument(decoratorExpression.arguments[0], typeChecker)
      ) {
        // The name is the only argument: @ObjectType('name');
        newArgumentsArray = [
          ...decoratorExpression.arguments,
          objectLiteralExpression,
        ];
      } else {
        // Options always a last parameter:
        // @ObjectType('name', {description: ''});
        // @ObjectType({description: ''});

        newArgumentsArray = decoratorExpression.arguments.map(
          (argument, index) => {
            if (index + 1 != decoratorExpression.arguments.length) {
              return argument;
            }

            // merge existing props with new props
            return safelyMergeObjects(f, objectLiteralExpression, argument);
          },
        );
      }

      return f.updateDecorator(
        decorator,
        f.updateCallExpression(
          decoratorExpression,
          decoratorExpression.expression,
          decoratorExpression.typeArguments,
          newArgumentsArray,
        ),
      );
    });
  }

  /**
   * Whether the only argument of a class decorator is the type name (a
   * string) rather than the options object.
   */
  private isTypeNameArgument(
    argument: ts.Expression,
    typeChecker: ts.TypeChecker,
  ): boolean {
    const type = typeChecker.getTypeAtLocation(argument);
    return (type.flags & ts.TypeFlags.StringLike) !== 0;
  }

  private amendFieldsDecorators(
    f: ts.NodeFactory,
    members: ts.NodeArray<ts.ClassElement>,
    pluginOptions: PluginOptions,
    hostFilename: string, // sourceFile.fileName,
    typeChecker: ts.TypeChecker | undefined,
  ): [ts.ClassElement[], ts.ObjectLiteralExpression] {
    const propertyAssignments: ts.PropertyAssignment[] = [];
    const updatedClassElements = members.map((member) => {
      const decorators = getDecorators(member);
      if (
        (ts.isPropertyDeclaration(member) || ts.isGetAccessor(member)) &&
        hasDecorators(decorators, [Field.name])
      ) {
        try {
          return updateDecoratorArguments(
            f,
            member,
            Field.name,
            (decoratorArguments) => {
              const typeFunction = this.getTypeFromFieldDecoratorOrUndefined(
                decoratorArguments,
                typeChecker,
                pluginOptions,
              );
              const options = this.getOptionsFromFieldDecoratorOrUndefined(
                decoratorArguments,
                typeFunction,
              );

              const { type, ...metadata } = this.createFieldMetadata(
                f,
                member,
                typeChecker,
                hostFilename,
                pluginOptions,
                typeFunction,
              );

              const serializedMetadata = serializePrimitiveObjectToAst(
                f,
                metadata as any,
              );

              propertyAssignments.push(
                f.createPropertyAssignment(
                  f.createIdentifier(member.name.getText()),
                  serializedMetadata,
                ),
              );
              return [
                type,
                options
                  ? safelyMergeObjects(f, serializedMetadata, options)
                  : serializedMetadata,
              ];
            },
          );
        } catch (e) {
          // omit error
          this.logMemberError(
            member,
            e,
            pluginOptions,
            'its "@Field()" decorator is left as written',
          );
        }
      }

      return member;
    });

    return [
      updatedClassElements,
      f.createObjectLiteralExpression(propertyAssignments),
    ];
  }

  private collectMetadataFromClassMembers(
    f: ts.NodeFactory,
    members: ts.ClassElement[],
    pluginOptions: PluginOptions,
    sourceFile: ts.SourceFile,
    typeChecker: ts.TypeChecker | undefined,
  ): ts.ObjectLiteralExpression {
    const properties: ts.PropertyAssignment[] = [];
    // "HideField" may be imported under another name
    const hideFieldNames = getDecoratorNamesInFile(sourceFile, [
      HideField.name,
    ]);
    const isHidden = (decorators: readonly ts.Decorator[]) =>
      hasDecorators(decorators, hideFieldNames) ||
      decorators.some(
        (decorator) =>
          getAliasedDecoratorName(decorator, typeChecker) === HideField.name,
      );

    members.forEach((member) => {
      const decorators = getDecorators(member);
      const modifiers = getModifiers(member);
      if (
        (ts.isPropertyDeclaration(member) || ts.isGetAccessor(member)) &&
        !ts.isPrivateIdentifier(member.name) &&
        !hasModifiers(modifiers, [
          ts.SyntaxKind.StaticKeyword,
          ts.SyntaxKind.PrivateKeyword,
          ts.SyntaxKind.ProtectedKeyword,
        ]) &&
        !hasDecorators(decorators, [Field.name]) &&
        !isHidden(decorators)
      ) {
        try {
          const metadata = this.createFieldMetadata(
            f,
            member,
            typeChecker,
            sourceFile.fileName,
            pluginOptions,
          );

          properties.push(
            f.createPropertyAssignment(
              f.createIdentifier(member.name.getText()),
              serializePrimitiveObjectToAst(f, metadata),
            ),
          );
        } catch (e) {
          // omit error
          this.logMemberError(
            member,
            e,
            pluginOptions,
            'it is not added to the metadata',
          );
        }
      }
    });

    return f.createObjectLiteralExpression(properties);
  }

  private logMemberError(
    member: ts.PropertyDeclaration | ts.GetAccessorDeclaration,
    error: unknown,
    pluginOptions: PluginOptions,
    consequence: string,
  ) {
    if (!pluginOptions.debug) {
      return;
    }
    let memberName = '';
    try {
      memberName = member.name.getText();
    } catch {
      // a synthesized node has no source text
    }
    const reason = error instanceof Error ? error.message : String(error);
    pluginDebugLogger.debug(
      `Could not process the member "${memberName}", so ${consequence}: ${reason}`,
    );
  }

  private updateClassDeclaration(
    f: ts.NodeFactory,
    node: ts.ClassDeclaration,
    members: ts.ClassElement[],
    propsMetadata: ts.ObjectLiteralExpression,
    pluginOptions: PluginOptions,
    typeChecker: ts.TypeChecker,
  ) {
    const method = f.createMethodDeclaration(
      [f.createModifier(ts.SyntaxKind.StaticKeyword)],
      undefined,
      f.createIdentifier(METADATA_FACTORY_NAME),
      undefined,
      undefined,
      [],
      undefined,
      f.createBlock([f.createReturnStatement(propsMetadata)], true),
    );

    const decorators = pluginOptions.introspectComments
      ? this.addDescriptionToClassDecorators(f, node, typeChecker)
      : getDecorators(node);

    return f.updateClassDeclaration(
      node,
      [...decorators, ...getModifiers(node)],
      node.name,
      node.typeParameters,
      node.heritageClauses,
      [...members, method],
    );
  }

  private getOptionsFromFieldDecoratorOrUndefined(
    decoratorArguments: ts.NodeArray<ts.Expression>,
    typeFunction: ts.Expression | undefined,
  ): ts.Expression | undefined {
    if (decoratorArguments.length > 1) {
      return decoratorArguments[1];
    }

    if (decoratorArguments.length === 1 && !typeFunction) {
      return decoratorArguments[0];
    }
  }

  /**
   * Returns the first argument of "@Field()" when it is the type function.
   * "Field" takes any function in that position (not only an arrow function
   * written in place), so it is kept as written:
   * - with two arguments, the first one is the type function unless it is
   *   "undefined", "void 0", "null" or an object literal;
   * - with a single argument, it is the type function when it is an arrow or
   *   a function expression, or when its static type is callable.
   */
  private getTypeFromFieldDecoratorOrUndefined(
    decoratorArguments: ts.NodeArray<ts.Expression>,
    typeChecker: ts.TypeChecker | undefined,
    pluginOptions: PluginOptions,
  ): ts.Expression | undefined {
    if (decoratorArguments.length === 0) {
      return undefined;
    }
    const argument = decoratorArguments[0];
    const expression = this.skipOuterExpressions(argument);
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) {
      return argument;
    }
    if (decoratorArguments.length > 1) {
      const isNotTypeFunction =
        (ts.isIdentifier(expression) && expression.text === 'undefined') ||
        ts.isVoidExpression(expression) ||
        expression.kind === ts.SyntaxKind.NullKeyword ||
        ts.isObjectLiteralExpression(expression);
      return isNotTypeFunction ? undefined : argument;
    }
    if (ts.isObjectLiteralExpression(expression) || !typeChecker) {
      return undefined;
    }
    const type = typeChecker.getTypeAtLocation(argument);
    if (!type) {
      return undefined;
    }
    if (hasFlag(type, ts.TypeFlags.Any)) {
      if (pluginOptions.debug) {
        pluginDebugLogger.debug(
          'The single argument of a "@Field()" decorator has the type "any", so it is treated as the field options rather than as the type function.',
        );
      }
      return undefined;
    }
    return typeChecker.getNonNullableType(type).getCallSignatures().length > 0
      ? argument
      : undefined;
  }

  /**
   * Skips parentheses, type assertions ("as", "<T>", "satisfies") and
   * non-null assertions around an expression.
   */
  private skipOuterExpressions(node: ts.Expression): ts.Expression {
    while (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      node = node.expression;
    }
    return node;
  }

  private createFieldMetadata(
    f: ts.NodeFactory,
    node: ts.PropertyDeclaration | ts.GetAccessorDeclaration,
    typeChecker: ts.TypeChecker,
    hostFilename = '',
    pluginOptions: PluginOptions = {},
    typeArrowFunction?: ts.Expression,
  ) {
    const type = typeChecker.getTypeAtLocation(node);
    const isNullable =
      !!node.questionToken || isNull(type) || isUndefined(type);
    let nullable: boolean | NullableList | undefined = isNullable || undefined;

    if (!typeArrowFunction) {
      nullable = isNullable || resolvesToNull(type, typeChecker) || undefined;
      if (hasNullableItems(type, typeChecker)) {
        nullable = nullable ? 'itemsAndList' : 'items';
      }
      typeArrowFunction =
        typeArrowFunction ||
        f.createArrowFunction(
          undefined,
          undefined,
          [],
          undefined,
          undefined,
          this.getTypeUsingTypeChecker(
            f,
            // Without a type annotation, the type is the inferred one
            node.type ?? node,
            typeChecker,
            hostFilename,
            pluginOptions,
          ),
        );
    }

    const description = pluginOptions.introspectComments
      ? getJSDocDescription(node)
      : undefined;

    const deprecationReason = pluginOptions.introspectComments
      ? getJsDocDeprecation(node)
      : undefined;

    return {
      nullable,
      type: typeArrowFunction,
      description,
      deprecationReason,
    };
  }

  private getTypeUsingTypeChecker(
    f: ts.NodeFactory,
    node: ts.TypeNode | ts.PropertyDeclaration | ts.GetAccessorDeclaration,
    typeChecker: ts.TypeChecker,
    hostFilename: string,
    options: PluginOptions,
  ) {
    if (ts.isUnionTypeNode(node)) {
      // Only the null and undefined members themselves: an alias such as `Maybe<T> = T | undefined` is a type
      const remainingTypes = node.types.filter((item) => {
        const type = typeChecker.getTypeAtLocation(item);
        return (
          !hasFlag(type, ts.TypeFlags.Null) &&
          !hasFlag(type, ts.TypeFlags.Undefined)
        );
      });

      if (remainingTypes.length === 1) {
        return this.getTypeUsingTypeChecker(
          f,
          remainingTypes[0],
          typeChecker,
          hostFilename,
          options,
        );
      }
    }

    let type = typeChecker.getTypeAtLocation(node);
    if (!type) {
      return undefined;
    }
    if (!ts.isTypeNode(node)) {
      // The inferred type of "readonly limit = 10" is the literal 10
      type = typeChecker.getBaseTypeOfLiteralType(type);
    }
    // The union may not be spelled out, as in `Maybe<string>` or an inferred type
    type = typeChecker.getNonNullableType(type);

    const typeReferenceDescriptor = getTypeReferenceAsString(type, typeChecker);
    if (!typeReferenceDescriptor.typeName) {
      return undefined;
    }

    return typeReferenceToIdentifier(
      typeReferenceDescriptor,
      hostFilename,
      options,
      f,
      type,
      this._typeImports,
      this.importsToAdd,
      this.hoistedTypeImports,
    );
  }

  private createEagerImports(
    f: ts.NodeFactory,
    options: PluginOptions,
  ): Array<ts.ImportEqualsDeclaration | ts.ImportDeclaration> {
    if (options.esmCompatible) {
      // Static namespace imports: they are hoisted by the ES module loader and
      // their bindings stay live, so self-references and import cycles resolve
      // instead of throwing ERR_REQUIRE_CYCLE_MODULE.
      return Array.from(this.hoistedTypeImports).map(([path, identifier]) =>
        createNamespaceImport(f, identifier, path),
      );
    }
    if (!this.importsToAdd.size) {
      return [];
    }

    return Array.from(this.importsToAdd).map((path, index) => {
      return createImportEquals(f, 'eager_import_' + index, path);
    });
  }

  private normalizeImportPath(pathToSource: string, path: string) {
    let relativePath = posix.relative(
      convertPath(pathToSource),
      convertPath(path),
    );
    relativePath = relativePath[0] !== '.' ? './' + relativePath : relativePath;
    return relativePath;
  }
}
