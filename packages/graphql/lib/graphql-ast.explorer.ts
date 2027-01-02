import { Injectable } from '@nestjs/common';
import { upperFirst } from 'es-toolkit';
import {
  DocumentNode,
  EnumTypeDefinitionNode,
  EnumTypeExtensionNode,
  FieldDefinitionNode,
  InputObjectTypeDefinitionNode,
  InputObjectTypeExtensionNode,
  InputValueDefinitionNode,
  InterfaceTypeDefinitionNode,
  InterfaceTypeExtensionNode,
  ObjectTypeDefinitionNode,
  ObjectTypeExtensionNode,
  OperationTypeDefinitionNode,
  ScalarTypeDefinitionNode,
  ScalarTypeExtensionNode,
  StringValueNode,
  TypeNode,
  TypeSystemDefinitionNode,
  TypeSystemExtensionNode,
  UnionTypeDefinitionNode,
  UnionTypeExtensionNode,
} from 'graphql';
import type {
  ClassDeclarationStructure,
  EnumDeclarationStructure,
  InterfaceDeclarationStructure,
  JSDocStructure,
  MethodDeclarationStructure,
  MethodSignatureStructure,
  OptionalKind,
  ParameterDeclarationStructure,
  PropertyDeclarationStructure,
  PropertySignatureStructure,
  SourceFile,
  TypeAliasDeclarationStructure,
} from 'ts-morph';
import { DEFINITIONS_FILE_HEADER } from './graphql.constants.js';

let tsMorphLib: typeof import('ts-morph') | undefined;

function getNodeName(node: any): string | undefined {
  return node?.name?.value;
}

function getNestedTypeNode(node: any): TypeNode | undefined {
  return node?.type;
}

export interface DefinitionsGeneratorOptions {
  /**
   * If true, the additional "__typename" field is generated for every object type.
   * @default false
   */
  emitTypenameField?: boolean;

  /**
   * If true, resolvers (query/mutation/etc) are generated as plain fields without arguments.
   * @default false
   */
  skipResolverArgs?: boolean;

  /**
   * If provided, specifies a default generated TypeScript type for custom scalars.
   * @default 'any'
   */
  defaultScalarType?: string;

  /**
   * If provided, specifies a mapping of types to use for custom scalars
   * @default undefined
   */
  customScalarTypeMapping?: Record<string, string | { name: string }>;

  /**
   * If provided, specifies a mapping of default scalar types (Int, Boolean, ID, Float, String).
   * @default undefined
   */
  defaultTypeMapping?: Partial<
    Record<'ID' | 'Float' | 'Int', 'string' | 'number'> &
      Record<'Boolean' | 'String', 'boolean' | 'string' | 'number'>
  >;

  /**
   * If provided, specifies a custom header to add after the
   * to the output file (eg. for custom type imports or comments)
   * @default undefined
   */
  additionalHeader?: string;

  /**
   * If true, enums are generated as string literal union types.
   * @default false
   */
  enumsAsTypes?: boolean;

  /**
   * If true, GraphQL descriptions are emitted as TSDoc/JSDoc comments
   * on the generated types and fields.
   * @default false
   */
  emitDescriptions?: boolean;

  /**
   * If provided, specifies a function to transform type names.
   * @example (name) => `${name}Schema`
   * @default undefined
   */
  typeName?: (name: string) => string;
}

@Injectable()
export class GraphQLAstExplorer {
  private readonly root = ['Query', 'Mutation', 'Subscription'];
  private typeNamesToKeep = new Set<string>();

  async explore(
    documentNode: DocumentNode,
    outputPath: string,
    mode: 'class' | 'interface',
    options: DefinitionsGeneratorOptions = {},
  ): Promise<SourceFile> {
    if (!documentNode) {
      return;
    }
    tsMorphLib = await import('ts-morph');
    const tsAstHelper = new tsMorphLib.Project({
      manipulationSettings: {
        newLineKind:
          process.platform === 'win32'
            ? tsMorphLib.NewLineKind.CarriageReturnLineFeed
            : tsMorphLib.NewLineKind.LineFeed,
      },
    });
    const tsFile = tsAstHelper.createSourceFile(outputPath, '', {
      overwrite: true,
    });

    let { definitions } = documentNode;
    definitions = [...definitions].sort((left, right) =>
      left.kind.localeCompare(right.kind),
    );

    // These are declared with the name from the schema, all other types are capitalized
    this.typeNamesToKeep = new Set(
      definitions
        .filter(
          ({ kind }) =>
            kind === 'ScalarTypeDefinition' ||
            kind === 'EnumTypeDefinition' ||
            kind === 'UnionTypeDefinition',
        )
        .map((item) => getNodeName(item)),
    );

    const fileStructure = tsFile.getStructure();

    const header = options.additionalHeader
      ? `${DEFINITIONS_FILE_HEADER}\n\n${options.additionalHeader}`
      : DEFINITIONS_FILE_HEADER;

    fileStructure.statements = [header];

    fileStructure.statements.push(
      ...definitions
        .map((item) =>
          this.toDefinitionStructures(
            item as Readonly<TypeSystemDefinitionNode>,
            mode,
            options,
          ),
        )
        .filter(Boolean),
    );

    fileStructure.statements.push({
      kind: tsMorphLib.StructureKind.TypeAlias,
      name: 'Nullable',
      isExported: false,
      type: 'T | null',
      typeParameters: [
        {
          name: 'T',
        },
      ],
    });

    tsFile.set(fileStructure);

    return tsFile;
  }

  toDefinitionStructures(
    item: Readonly<TypeSystemDefinitionNode | TypeSystemExtensionNode>,
    mode: 'class' | 'interface',
    options: DefinitionsGeneratorOptions,
  ) {
    switch (item.kind) {
      case 'SchemaDefinition':
        return this.toRootSchemaDefinitionStructure(item.operationTypes, mode);
      case 'ObjectTypeDefinition':
      case 'ObjectTypeExtension':
      case 'InputObjectTypeDefinition':
      case 'InputObjectTypeExtension':
        return this.toObjectTypeDefinitionStructure(item, mode, options);
      case 'InterfaceTypeDefinition':
      case 'InterfaceTypeExtension':
        return this.toObjectTypeDefinitionStructure(item, 'interface', options);
      case 'ScalarTypeDefinition':
      case 'ScalarTypeExtension':
        return this.toScalarDefinitionStructure(item, options);
      case 'EnumTypeDefinition':
      case 'EnumTypeExtension':
        return this.toEnumDefinitionStructure(item, options);
      case 'UnionTypeDefinition':
      case 'UnionTypeExtension':
        return this.toUnionDefinitionStructure(item, options);
    }
  }

  toRootSchemaDefinitionStructure(
    operationTypes: ReadonlyArray<OperationTypeDefinitionNode>,
    mode: 'class' | 'interface',
  ): ClassDeclarationStructure | InterfaceDeclarationStructure {
    const structureKind =
      mode === 'class'
        ? tsMorphLib.StructureKind.Class
        : tsMorphLib.StructureKind.Interface;

    const properties = operationTypes
      .filter(Boolean)
      .map((item) => {
        const tempOperationName = item.operation;
        const typeName = getNodeName(item.type);
        const interfaceName = typeName || tempOperationName;
        return {
          name: interfaceName,
          type: this.addSymbolIfRoot(upperFirst(interfaceName)),
        };
      })
      .filter(Boolean);

    return {
      name: 'ISchema',
      isExported: true,
      kind: structureKind,
      properties: properties,
    };
  }

  toObjectTypeDefinitionStructure(
    item:
      | ObjectTypeDefinitionNode
      | ObjectTypeExtensionNode
      | InputObjectTypeDefinitionNode
      | InputObjectTypeExtensionNode
      | InterfaceTypeDefinitionNode
      | InterfaceTypeExtensionNode,
    mode: 'class' | 'interface',
    options: DefinitionsGeneratorOptions,
  ): ClassDeclarationStructure | InterfaceDeclarationStructure {
    const parentName = getNodeName(item);
    if (!parentName) {
      return;
    }
    const structureKind =
      mode === 'class'
        ? tsMorphLib.StructureKind.Class
        : tsMorphLib.StructureKind.Interface;
    const isRoot = this.root.indexOf(parentName) >= 0;
    // Don't transform root type names (Query, Mutation, Subscription)
    const transformedName = isRoot
      ? parentName
      : this.getTransformedTypeName(parentName, options);
    const parentStructure:
      | ClassDeclarationStructure
      | InterfaceDeclarationStructure = {
      name: this.addSymbolIfRoot(upperFirst(transformedName)),
      isExported: true,
      isAbstract: isRoot && mode === 'class',
      kind: structureKind,
      docs: this.getDescriptionDocs(item, options),
      properties: [],
      methods: [],
    };

    const interfaces = 'interfaces' in item ? item.interfaces ?? [] : [];
    if (interfaces.length > 0) {
      if (mode === 'class') {
        (parentStructure as ClassDeclarationStructure).implements = interfaces
          .map((element) => {
            const interfaceName = getNodeName(element);
            return interfaceName ? this.getType(interfaceName, options) : null;
          })
          .filter(Boolean);
      } else {
        parentStructure.extends = interfaces
          .map((element) => {
            const interfaceName = getNodeName(element);
            return interfaceName ? this.getType(interfaceName, options) : null;
          })
          .filter(Boolean);
      }
    }

    const isObjectType = item.kind === 'ObjectTypeDefinition';
    if (isObjectType && options.emitTypenameField) {
      parentStructure.properties.push({
        name: '__typename',
        type: `'${parentName}'`,
        hasQuestionToken: true,
      });
    }

    if (!this.isRoot(parentStructure.name) || options.skipResolverArgs) {
      const properties: readonly (OptionalKind<PropertyDeclarationStructure> &
        OptionalKind<PropertySignatureStructure>)[] = (
        (item.fields || []) as (
          | FieldDefinitionNode
          | InputValueDefinitionNode
        )[]
      )
        .map((element) => this.toPropertyDeclarationStructure(element, options))
        .filter(Boolean);

      parentStructure.properties.push(...properties);
    } else {
      const methods: readonly (OptionalKind<MethodDeclarationStructure> &
        OptionalKind<MethodSignatureStructure>)[] = (
        (item.fields || []) as (
          | FieldDefinitionNode
          | InputValueDefinitionNode
        )[]
      )
        .map((element) =>
          this.toMethodDeclarationStructure(element, mode, options),
        )
        .filter(Boolean);

      parentStructure.methods.push(...methods);
    }
    return parentStructure;
  }

  toPropertyDeclarationStructure(
    item: FieldDefinitionNode | InputValueDefinitionNode,
    options: DefinitionsGeneratorOptions,
  ): OptionalKind<PropertyDeclarationStructure> &
    OptionalKind<PropertySignatureStructure> {
    const propertyName = getNodeName(item);
    if (!propertyName) {
      return undefined;
    }
    const federatedFields = ['_entities', '_service'];
    if (federatedFields.includes(propertyName)) {
      return undefined;
    }

    const { name: type, required } = this.getFieldTypeDefinition(
      item.type,
      options,
    );

    return {
      name: propertyName,
      type: this.addSymbolIfRoot(type),
      hasQuestionToken: !required,
      docs: this.getDescriptionDocs(item, options),
    };
  }

  toMethodDeclarationStructure(
    item: FieldDefinitionNode | InputValueDefinitionNode,
    mode: 'class' | 'interface',
    options: DefinitionsGeneratorOptions,
  ): OptionalKind<MethodDeclarationStructure> &
    OptionalKind<MethodSignatureStructure> {
    const propertyName = getNodeName(item);
    if (!propertyName) {
      return;
    }
    const federatedFields = ['_entities', '_service'];
    if (federatedFields.includes(propertyName)) {
      return;
    }

    const { name: type } = this.getFieldTypeDefinition(item.type, options);

    return {
      isAbstract: mode === 'class',
      name: propertyName,
      returnType: `${type} | Promise<${type}>`,
      docs: this.getDescriptionDocs(item, options),
      parameters: this.getFunctionParameters(
        (item as FieldDefinitionNode).arguments,
        options,
      ),
    };
  }

  getFieldTypeDefinition(
    typeNode: TypeNode,
    options: DefinitionsGeneratorOptions,
  ): {
    name: string;
    required: boolean;
  } {
    const stringifyType = (typeNode: TypeNode) => {
      const { type, required } = this.unwrapTypeIfNonNull(typeNode);
      const isArray = type.kind === 'ListType';

      if (isArray) {
        const arrayType = getNestedTypeNode(type);
        if (!arrayType) {
          return 'unknown';
        }
        return required
          ? `${stringifyType(arrayType)}[]`
          : `Nullable<${stringifyType(arrayType)}[]>`;
      }
      const typeName = this.addSymbolIfRoot(getNodeName(type) ?? 'unknown');
      return required
        ? this.getType(typeName, options)
        : `Nullable<${this.getType(typeName, options)}>`;
    };

    const { required } = this.unwrapTypeIfNonNull(typeNode);
    return {
      name: stringifyType(typeNode),
      required,
    };
  }

  unwrapTypeIfNonNull(type: TypeNode): {
    type: TypeNode;
    required: boolean;
  } {
    const isNonNullType = type.kind === 'NonNullType';
    if (isNonNullType) {
      const nestedType = getNestedTypeNode(type);
      return {
        type: nestedType ? this.unwrapTypeIfNonNull(nestedType).type : type,
        required: isNonNullType,
      };
    }
    return { type, required: false };
  }

  getType(typeName: string, options: DefinitionsGeneratorOptions): string {
    const defaults = this.getDefaultTypes(options);
    const isDefault = defaults[typeName];
    if (isDefault) {
      return defaults[typeName];
    }
    const transformedName = this.getTransformedTypeName(typeName, options);
    return this.typeNamesToKeep.has(typeName)
      ? transformedName
      : upperFirst(transformedName);
  }

  getDefaultTypes(options: DefinitionsGeneratorOptions): {
    [type: string]: string;
  } {
    return {
      String: options.defaultTypeMapping?.String ?? 'string',
      Int: options.defaultTypeMapping?.Int ?? 'number',
      Boolean: options.defaultTypeMapping?.Boolean ?? 'boolean',
      ID: options.defaultTypeMapping?.ID ?? 'string',
      Float: options.defaultTypeMapping?.Float ?? 'number',
    };
  }

  getFunctionParameters(
    inputs: ReadonlyArray<InputValueDefinitionNode>,
    options: DefinitionsGeneratorOptions,
  ): ParameterDeclarationStructure[] {
    if (!inputs) {
      return [];
    }
    const parameters = inputs
      .map((element) => {
        const { name, required } = this.getFieldTypeDefinition(
          element.type,
          options,
        );
        const elementName = getNodeName(element);
        if (!elementName) {
          return undefined;
        }
        return {
          // Arguments are passed by position, so the parameter can be renamed
          name: this.isReservedWord(elementName)
            ? `_${elementName}`
            : elementName,
          type: name,
          hasQuestionToken: !required,
          kind: tsMorphLib.StructureKind.Parameter,
        };
      })
      .filter(Boolean) as ParameterDeclarationStructure[];

    let hasRequiredAfter = false;
    for (let i = parameters.length - 1; i >= 0; i--) {
      const parameter = parameters[i];
      if (!parameter.hasQuestionToken) {
        hasRequiredAfter = true;
      } else if (hasRequiredAfter) {
        parameter.type = `${parameter.type} | undefined`;
        parameter.hasQuestionToken = false;
      }
    }

    return parameters;
  }

  toScalarDefinitionStructure(
    item: ScalarTypeDefinitionNode | ScalarTypeExtensionNode,
    options: DefinitionsGeneratorOptions,
  ): TypeAliasDeclarationStructure {
    const name = getNodeName(item);
    if (!name) {
      return undefined;
    }

    const getMapping = (scalar: string) => {
      const typeMapping = options.customScalarTypeMapping?.[scalar];
      return typeof typeMapping === 'string' ? typeMapping : typeMapping?.name;
    };
    const isDate = name === 'Date';
    let mappedTypeName =
      getMapping(name) ?? (isDate ? 'Date' : options.defaultScalarType);

    const transformedName = this.getTransformedTypeName(name, options);
    // "Date" refers to the built-in type, unless it is renamed or mapped to another type
    if (isDate && mappedTypeName === transformedName) {
      return undefined;
    }
    // "type Date" hides the built-in type from the mappings that refer to it
    if (
      (getMapping('Date') ?? 'Date') !== 'Date' &&
      this.getTransformedTypeName('Date', options) === 'Date'
    ) {
      mappedTypeName = mappedTypeName?.replace(
        /(?<![\w$.])Date(?![\w$])/g,
        'globalThis.Date',
      );
    }

    return {
      kind: tsMorphLib.StructureKind.TypeAlias,
      name: transformedName,
      type: mappedTypeName ?? 'any',
      isExported: true,
      docs: this.getDescriptionDocs(item, options),
    };
  }

  toEnumDefinitionStructure(
    item: EnumTypeDefinitionNode | EnumTypeExtensionNode,
    options: DefinitionsGeneratorOptions,
  ): TypeAliasDeclarationStructure | EnumDeclarationStructure {
    const name = getNodeName(item);
    if (!name) {
      return undefined;
    }
    const transformedName = this.getTransformedTypeName(name, options);

    if (options.enumsAsTypes) {
      const values = item.values.map((value) => `"${getNodeName(value)}"`);
      return {
        kind: tsMorphLib.StructureKind.TypeAlias,
        name: transformedName,
        type: values.join(' | '),
        isExported: true,
        docs: this.getDescriptionDocs(item, options),
      };
    }
    const members = item.values.map((value) => ({
      name: getNodeName(value),
      value: getNodeName(value),
      docs: this.getDescriptionDocs(value, options),
    }));
    return {
      kind: tsMorphLib.StructureKind.Enum,
      name: transformedName,
      members,
      isExported: true,
      docs: this.getDescriptionDocs(item, options),
    };
  }

  toUnionDefinitionStructure(
    item: UnionTypeDefinitionNode | UnionTypeExtensionNode,
    options: DefinitionsGeneratorOptions,
  ): TypeAliasDeclarationStructure {
    const name = getNodeName(item);
    if (!name) {
      return undefined;
    }
    const transformedName = this.getTransformedTypeName(name, options);

    const types: string[] = item.types
      .map((value) => {
        const typeName = getNodeName(value);
        return typeName ? this.getType(typeName, options) : null;
      })
      .filter(Boolean) as string[];

    return {
      kind: tsMorphLib.StructureKind.TypeAlias,
      name: transformedName,
      type: types.join(' | '),
      isExported: true,
      docs: this.getDescriptionDocs(item, options),
    };
  }

  addSymbolIfRoot(name: string): string {
    return this.root.indexOf(name) >= 0 ? `I${name}` : name;
  }

  isRoot(name: string): boolean {
    return ['IQuery', 'IMutation', 'ISubscription'].indexOf(name) >= 0;
  }

  private getTransformedTypeName(
    name: string,
    options: DefinitionsGeneratorOptions,
  ): string {
    if (!options.typeName) {
      return name;
    }
    return options.typeName(name);
  }

  private getDescriptionDocs(
    item: {
      readonly kind: string;
      readonly description?: StringValueNode | null;
    },
    options: DefinitionsGeneratorOptions,
  ): OptionalKind<JSDocStructure>[] | undefined {
    const description = item.description?.value;
    if (!options.emitDescriptions || !description) {
      return undefined;
    }
    // "*/" in a description would close the emitted comment early
    return [{ description: description.replaceAll('*/', '*\\/') }];
  }

  /** Whether `name` is a reserved word in TypeScript modules, e.g. "class" or "private". */
  private isReservedWord(name: string): boolean {
    const { ts } = tsMorphLib;
    const token = ts
      .createScanner(ts.ScriptTarget.Latest, true, undefined, name)
      .scan();
    return (
      token >= ts.SyntaxKind.FirstReservedWord &&
      token <= ts.SyntaxKind.LastFutureReservedWord
    );
  }
}
