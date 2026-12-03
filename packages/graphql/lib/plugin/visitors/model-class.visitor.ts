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
} from '../utils/plugin-utils.js';
import { typeReferenceToIdentifier } from '../utils/type-reference-to-identifier.util.js';

const CLASS_DECORATORS = [
  ObjectType.name,
  InterfaceType.name,
  InputType.name,
  ArgsType.name,
];

// ArgsTypeOptions does not accept a "description" property.
const CLASS_DECORATORS_WITH_DESCRIPTION = [
  ObjectType.name,
  InterfaceType.name,
  InputType.name,
];

function isStringLikeType(type: ts.Type): boolean {
  if ((type.flags & ts.TypeFlags.StringLike) !== 0) {
    return true;
  }
  if (type.isUnion()) {
    return (
      type.types.length > 0 &&
      type.types.every(
        (member) => (member.flags & ts.TypeFlags.StringLike) !== 0,
      )
    );
  }
  return false;
}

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
        const isExported = node.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        );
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
          const attributeKey = node.name.getText();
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

  private classifySingleClassDecoratorArg(
    argument: ts.Expression,
    decoratorName: string,
    typeChecker: ts.TypeChecker | undefined,
    pluginOptions: PluginOptions,
  ): 'string-name' | 'options' | 'skip' {
    const expression = this.skipOuterExpressions(argument);
    if (
      ts.isStringLiteralLike(expression) ||
      ts.isTemplateExpression(expression)
    ) {
      return 'string-name';
    }
    if (ts.isObjectLiteralExpression(expression) || !typeChecker) {
      return 'options';
    }
    try {
      const type = typeChecker.getTypeAtLocation(argument);
      if (!type) {
        return 'options';
      }
      if (hasFlag(type, ts.TypeFlags.Any)) {
        if (pluginOptions.debug) {
          pluginDebugLogger.debug(
            `The single argument of a "@${decoratorName}()" decorator has the type "any", so it is treated as the decorator options rather than as the type name.`,
          );
        }
        return 'options';
      }
      if (isStringLikeType(type)) {
        return 'string-name';
      }
      if (
        type.isUnion() &&
        type.types.some(
          (member) => (member.flags & ts.TypeFlags.StringLike) !== 0,
        )
      ) {
        return 'skip';
      }
      return 'options';
    } catch {
      return 'skip';
    }
  }

  private addDescriptionToClassDecorators(
    f: ts.NodeFactory,
    node: ts.ClassDeclaration,
    typeChecker: ts.TypeChecker | undefined,
    pluginOptions: PluginOptions,
  ) {
    const description = getJSDocDescription(node);
    const decorators = getDecorators(node);
    if (!description) {
      return decorators;
    }

    // get one of allowed decorators from list
    return decorators.map((decorator) => {
      const decoratorName = getDecoratorName(decorator);
      if (!CLASS_DECORATORS_WITH_DESCRIPTION.includes(decoratorName)) {
        return decorator;
      }

      if (!ts.isCallExpression(decorator.expression)) {
        return decorator;
      }

      const decoratorExpression = decorator.expression;
      if (decoratorExpression.arguments.some(ts.isSpreadElement)) {
        return decorator;
      }

      const objectLiteralExpression = serializePrimitiveObjectToAst(f, {
        description,
      });

      let newArgumentsArray: ts.Expression[] = [];

      if (decoratorExpression.arguments.length === 0) {
        newArgumentsArray = [objectLiteralExpression];
      } else if (decoratorExpression.arguments.length === 1) {
        const argument = decoratorExpression.arguments[0];
        const classification = this.classifySingleClassDecoratorArg(
          argument,
          decoratorName,
          typeChecker,
          pluginOptions,
        );
        if (classification === 'skip') {
          return decorator;
        }
        newArgumentsArray =
          classification === 'string-name'
            ? [argument, objectLiteralExpression]
            : [safelyMergeObjects(f, objectLiteralExpression, argument)];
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
    typeChecker: ts.TypeChecker | undefined,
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
      ? this.addDescriptionToClassDecorators(
          f,
          node,
          typeChecker,
          pluginOptions,
        )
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

    if (!typeArrowFunction) {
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
            node.type,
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
      nullable: isNullable || undefined,
      type: typeArrowFunction,
      description,
      deprecationReason,
    };
  }

  private getTypeUsingTypeChecker(
    f: ts.NodeFactory,
    node: ts.TypeNode,
    typeChecker: ts.TypeChecker,
    hostFilename: string,
    options: PluginOptions,
  ) {
    if (node && ts.isUnionTypeNode(node)) {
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

    const type = typeChecker.getTypeAtLocation(node);
    if (!type) {
      return undefined;
    }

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
