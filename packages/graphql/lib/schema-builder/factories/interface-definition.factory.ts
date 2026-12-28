import { Injectable } from '@nestjs/common';
import { isUndefined } from '@nestjs/common/utils/shared.utils.js';
import {
  GraphQLAbstractType,
  GraphQLFieldConfigMap,
  GraphQLInterfaceType,
  GraphQLObjectType,
  GraphQLResolveInfo,
  GraphQLSchema,
  isInterfaceType,
} from 'graphql';
import { BuildSchemaOptions } from '../../interfaces/index.js';
import { InterfaceNotRegisteredError } from '../errors/interface-not-registered.error.js';
import { ReturnTypeCannotBeResolvedError } from '../errors/return-type-cannot-be-resolved.error.js';
import { InterfaceMetadata } from '../metadata/interface.metadata.js';
import { OrphanedReferenceRegistry } from '../services/orphaned-reference.registry.js';
import { TypeFieldsAccessor } from '../services/type-fields.accessor.js';
import { TypeDefinitionsStorage } from '../storages/type-definitions.storage.js';
import { TypeMetadataStorage } from '../storages/type-metadata.storage.js';
import { getInterfacesArray } from '../utils/get-interfaces-array.util.js';
import { getTypeFieldExtensions } from '../utils/type-field-inheritance.util.js';
import { setTypeTarget } from '../utils/type-target.util.js';
import { ArgsFactory } from './args.factory.js';
import { AstDefinitionNodeFactory } from './ast-definition-node.factory.js';
import { OutputTypeFactory } from './output-type.factory.js';
import { ResolveTypeFactory } from './resolve-type.factory.js';

export interface InterfaceTypeDefinition {
  target: Function;
  type: GraphQLInterfaceType;
  isAbstract: boolean;
  interfaces: Function[];
}

/**
 * Returns the most derived of the given classes that the value is an instance
 * of, so that an instance of a subclass is not resolved as its parent class.
 */
export function getMostDerivedType<T extends Function>(
  instance: unknown,
  types: readonly T[],
): T | undefined {
  return types
    .filter((type) => instance instanceof type)
    .reduce<T | undefined>(
      (mostDerived, type) =>
        !mostDerived || type.prototype instanceof mostDerived
          ? type
          : mostDerived,
      undefined,
    );
}

@Injectable()
export class InterfaceDefinitionFactory {
  constructor(
    private readonly resolveTypeFactory: ResolveTypeFactory,
    private readonly typeDefinitionsStorage: TypeDefinitionsStorage,
    private readonly outputTypeFactory: OutputTypeFactory,
    private readonly orphanedReferenceRegistry: OrphanedReferenceRegistry,
    private readonly typeFieldsAccessor: TypeFieldsAccessor,
    private readonly argsFactory: ArgsFactory,
    private readonly astDefinitionNodeFactory: AstDefinitionNodeFactory,
  ) {}

  public create(
    metadata: InterfaceMetadata,
    options: BuildSchemaOptions,
  ): InterfaceTypeDefinition {
    const prototype = Object.getPrototypeOf(metadata.target);
    const getParentType = () => {
      const parentTypeDefinition =
        this.typeDefinitionsStorage.getObjectTypeByTarget(prototype) ||
        this.typeDefinitionsStorage.getInterfaceByTarget(prototype);
      return parentTypeDefinition ? parentTypeDefinition.type : undefined;
    };
    const resolveType = this.createResolveTypeFn(metadata, () => type);
    const type = new GraphQLInterfaceType({
      name: metadata.name,
      description: metadata.description,
      fields: this.generateFields(metadata, options, getParentType),
      interfaces: this.generateInterfaces(metadata, getParentType),
      resolveType,
      /**
       * AST node has to be manually created in order to define directives
       * (more on this topic here: https://github.com/graphql/graphql-js/issues/1343)
       */
      astNode: this.astDefinitionNodeFactory.createInterfaceTypeNode(
        metadata.name,
        metadata.directives,
      ),
      extensions: metadata.extensions,
    });
    const definition: InterfaceTypeDefinition = {
      target: metadata.target,
      isAbstract: metadata.isAbstract || false,
      interfaces: getInterfacesArray(metadata.interfaces),
      type,
    };
    setTypeTarget(definition.type, definition.target);
    return definition;
  }

  private createResolveTypeFn(
    metadata: InterfaceMetadata,
    getInterfaceType: () => GraphQLInterfaceType,
  ) {
    // The object types of the schema being generated. They stay readable at
    // run time after the storage is cleared to generate another schema, and
    // unlike the metadata of every object type in the process, they do not
    // include classes outside the schema that share a name with its types
    // (see `GraphQLSchemaFactory.create()`).
    const generatedObjectTypes =
      this.typeDefinitionsStorage.getGeneratedObjectTypes();
    const implementedTypes = TypeMetadataStorage.getObjectTypesMetadata()
      .filter((objectType) => {
        const interfaces = getInterfacesArray(objectType.interfaces);
        return interfaces.includes(metadata.target);
      })
      .map((objectType) => objectType.target);

    /**
     * The classes of the object types that implement the interface in the
     * schema being executed, which includes the subclasses that implement it
     * through their parent class only.
     */
    const possibleTypesBySchema = new WeakMap<GraphQLSchema, Function[]>();
    const getPossibleTypes = (
      info?: GraphQLResolveInfo,
      abstractType?: GraphQLAbstractType,
    ) => {
      const definitions = generatedObjectTypes.getAll();
      const schema = info?.schema;
      if (definitions.length === 0 || !schema) {
        // Not generated as part of a schema
        return implementedTypes;
      }
      let possibleTypes = possibleTypesBySchema.get(schema);
      if (possibleTypes) {
        return possibleTypes;
      }
      // The interface may have been renamed by a schema transform, in which
      // case it is only found through the type being resolved, if passed
      // (graphql-jit does not pass it).
      const interfaceType = isInterfaceType(abstractType)
        ? abstractType
        : schema.getType(metadata.name);
      if (isInterfaceType(interfaceType)) {
        // The schema executed is usually a copy of the generated one (e.g.
        // rebuilt from its SDL), so its types are matched by name.
        const names = new Set(
          schema.getPossibleTypes(interfaceType).map(({ name }) => name),
        );
        possibleTypes = definitions
          .filter(({ type }) => names.has(type.name))
          .map(({ target }) => target);
      } else {
        const ownType = getInterfaceType();
        possibleTypes = definitions
          .filter(
            ({ type }) =>
              !!schema.getType(type.name) &&
              type.getInterfaces().includes(ownType),
          )
          .map(({ target }) => target);
      }
      possibleTypesBySchema.set(schema, possibleTypes);
      return possibleTypes;
    };

    return metadata.resolveType
      ? this.resolveTypeFactory.getResolveTypeFunction(metadata.resolveType)
      : (
          instance: any,
          _context: unknown,
          info?: GraphQLResolveInfo,
          abstractType?: GraphQLAbstractType,
        ) => {
          const target = getMostDerivedType(
            instance,
            getPossibleTypes(info, abstractType),
          );
          if (!target) {
            if (Reflect.has(instance, '__typename')) {
              return instance.__typename;
            }
            throw new ReturnTypeCannotBeResolvedError(metadata.name);
          }
          return generatedObjectTypes.getName(target);
        };
  }

  private generateFields(
    metadata: InterfaceMetadata,
    options: BuildSchemaOptions,
    getParentType: () => GraphQLObjectType | GraphQLInterfaceType,
  ): () => GraphQLFieldConfigMap<any, any> {
    const prototype = Object.getPrototypeOf(metadata.target);
    metadata.properties.forEach(({ typeFn }) =>
      this.orphanedReferenceRegistry.addToRegistryIfOrphaned(typeFn()),
    );

    return () => {
      let fields: GraphQLFieldConfigMap<any, any> = {};

      let properties = [];
      if (metadata.interfaces) {
        properties = this.typeFieldsAccessor.getInterfaceProperties(
          metadata,
          getParentType(),
          (target) =>
            !!(
              this.typeDefinitionsStorage.getObjectTypeByTarget(target) ||
              this.typeDefinitionsStorage.getInterfaceByTarget(target)
            ),
        );
      }
      // With the metadata of the field resolver of a supertype it runs
      properties = properties
        .concat(metadata.properties)
        .map((field) =>
          TypeMetadataStorage.withBoundFieldResolver(metadata, field),
        );

      properties.forEach((field) => {
        const type = this.outputTypeFactory.create(
          field.name,
          field.typeFn(),
          options,
          field.options,
        );
        fields[field.schemaName] = {
          description: field.description,
          type,
          args: this.argsFactory.create(field.methodArgs, options),
          resolve: this.typeFieldsAccessor.createFieldResolver(
            field,
            options,
            metadata.target,
          ),
          deprecationReason: field.deprecationReason,
          /**
           * AST node has to be manually created in order to define directives
           * (more on this topic here: https://github.com/graphql/graphql-js/issues/1343)
           */
          astNode: this.astDefinitionNodeFactory.createFieldNode(
            field.name,
            type,
            field.directives,
          ),
          extensions: {
            complexity: field.complexity,
            ...getTypeFieldExtensions(field, metadata.target),
          },
        };
      });

      if (!isUndefined(prototype.prototype)) {
        const parentClassRef = getParentType();
        if (parentClassRef) {
          const parentFields = this.typeFieldsAccessor.extractInheritedFields(
            parentClassRef,
            metadata.target,
            options,
          );
          fields = {
            ...parentFields,
            ...fields,
          };
        }
      }
      return fields;
    };
  }

  private generateInterfaces(
    metadata: InterfaceMetadata,
    getParentType: () => GraphQLObjectType | GraphQLInterfaceType,
  ) {
    const prototype = Object.getPrototypeOf(metadata.target);

    return () => {
      const interfaces: GraphQLInterfaceType[] = getInterfacesArray(
        metadata.interfaces,
      ).map((item: Function) => {
        const definition =
          this.typeDefinitionsStorage.getInterfaceByTarget(item);
        if (!definition) {
          throw new InterfaceNotRegisteredError(metadata.name, item);
        }
        return definition.type;
      });
      if (!isUndefined(prototype)) {
        const parentClass = getParentType();
        if (!parentClass) {
          return interfaces;
        }
        const parentInterfaces = parentClass.getInterfaces?.() ?? [];
        return Array.from(new Set([...interfaces, ...parentInterfaces]));
      }
      return interfaces;
    };
  }
}
