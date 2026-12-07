import { Injectable } from '@nestjs/common';
import { GraphQLSchema } from 'graphql';
import { BuildSchemaOptions } from '../interfaces/index.js';
import {
  ClassMetadata,
  EnumMetadata,
  UnionMetadata,
} from './metadata/index.js';
import { InterfaceMetadata } from './metadata/interface.metadata.js';
import { ObjectTypeMetadata } from './metadata/object-type.metadata.js';
import { EnumDefinitionFactory } from './factories/enum-definition.factory.js';
import { InputTypeDefinitionFactory } from './factories/input-type-definition.factory.js';
import { InterfaceDefinitionFactory } from './factories/interface-definition.factory.js';
import { ObjectTypeDefinitionFactory } from './factories/object-type-definition.factory.js';
import { UnionDefinitionFactory } from './factories/union-definition.factory.js';
import { OrphanedReferenceRegistry } from './services/orphaned-reference.registry.js';
import { TypeDefinitionsStorage } from './storages/type-definitions.storage.js';
import { TypeMetadataStorage } from './storages/type-metadata.storage.js';

@Injectable()
export class TypeDefinitionsGenerator {
  constructor(
    private readonly typeDefinitionsStorage: TypeDefinitionsStorage,
    private readonly enumDefinitionFactory: EnumDefinitionFactory,
    private readonly inputTypeDefinitionFactory: InputTypeDefinitionFactory,
    private readonly objectTypeDefinitionFactory: ObjectTypeDefinitionFactory,
    private readonly interfaceDefinitionFactory: InterfaceDefinitionFactory,
    private readonly unionDefinitionFactory: UnionDefinitionFactory,
    private readonly orphanedReferenceRegistry: OrphanedReferenceRegistry,
  ) {}

  generate(options: BuildSchemaOptions, includeModules?: Function[]) {
    // Clear previous type definitions and orphaned references
    // to support multiple schema generation
    this.typeDefinitionsStorage.clear();
    this.orphanedReferenceRegistry.clear();

    if (includeModules?.length) {
      // Filter metadata by modules
      this.generateUnionDefs(
        TypeMetadataStorage.getUnionsMetadataByModules(includeModules),
      );
      this.generateEnumDefs(
        TypeMetadataStorage.getEnumsMetadataByModules(includeModules),
      );
      this.generateInterfaceDefs(
        options,
        TypeMetadataStorage.getInterfacesMetadataByModules(includeModules),
      );
      this.generateObjectTypeDefs(
        options,
        TypeMetadataStorage.getObjectTypesMetadataByModules(includeModules),
      );
      this.generateInputTypeDefs(
        options,
        TypeMetadataStorage.getInputTypesMetadataByModules(includeModules),
      );
    } else {
      // Use all metadata when no module filter is specified
      this.generateUnionDefs();
      this.generateEnumDefs();
      this.generateInterfaceDefs(options);
      this.generateObjectTypeDefs(options);
      this.generateInputTypeDefs(options);
    }
  }

  /**
   * Records which of the generated object types are part of the schema built
   * from them, for the "resolveType" functions of its interfaces.
   */
  bindSchema(schema: GraphQLSchema) {
    this.typeDefinitionsStorage.getGeneratedObjectTypes().bindSchema(schema);
  }

  private generateInputTypeDefs(
    options: BuildSchemaOptions,
    metadata?: ClassMetadata[],
  ) {
    const inputTypeMetadata =
      metadata ?? TypeMetadataStorage.getInputTypesMetadata();
    const inputTypeDefs = inputTypeMetadata.map((item) =>
      this.inputTypeDefinitionFactory.create(item, options),
    );
    this.typeDefinitionsStorage.addInputTypes(inputTypeDefs);
  }

  private generateObjectTypeDefs(
    options: BuildSchemaOptions,
    metadata?: ObjectTypeMetadata[],
  ) {
    const objectTypeMetadata =
      metadata ?? TypeMetadataStorage.getObjectTypesMetadata();
    const objectTypeDefs = objectTypeMetadata.map((item) =>
      this.objectTypeDefinitionFactory.create(item, options),
    );
    this.typeDefinitionsStorage.addObjectTypes(objectTypeDefs);
  }

  private generateInterfaceDefs(
    options: BuildSchemaOptions,
    metadata?: InterfaceMetadata[],
  ) {
    const interfaceMetadata =
      metadata ?? TypeMetadataStorage.getInterfacesMetadata();
    const interfaceDefs = interfaceMetadata.map((item) =>
      this.interfaceDefinitionFactory.create(item, options),
    );
    this.typeDefinitionsStorage.addInterfaces(interfaceDefs);
  }

  private generateEnumDefs(metadata?: EnumMetadata[]) {
    const enumMetadata = metadata ?? TypeMetadataStorage.getEnumsMetadata();
    const enumDefs = enumMetadata.map((item) =>
      this.enumDefinitionFactory.create(item),
    );
    this.typeDefinitionsStorage.addEnums(enumDefs);
  }

  private generateUnionDefs(metadata?: UnionMetadata[]) {
    const unionMetadata = metadata ?? TypeMetadataStorage.getUnionsMetadata();
    const unionDefs = unionMetadata.map((item) =>
      this.unionDefinitionFactory.create(item),
    );
    this.typeDefinitionsStorage.addUnions(unionDefs);
  }
}
