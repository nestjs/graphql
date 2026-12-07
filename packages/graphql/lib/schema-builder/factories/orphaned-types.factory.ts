import { Injectable } from '@nestjs/common';
import { GraphQLNamedType } from 'graphql';
import { OrphanedReferenceRegistry } from '../services/orphaned-reference.registry.js';
import { TypeDefinitionsStorage } from '../storages/type-definitions.storage.js';
import { getInterfacesArray } from '../utils/get-interfaces-array.util.js';
import { InterfaceTypeDefinition } from './interface-definition.factory.js';
import { ObjectTypeDefinition } from './object-type-definition.factory.js';

@Injectable()
export class OrphanedTypesFactory {
  constructor(
    private readonly typeDefinitionsStorage: TypeDefinitionsStorage,
    private readonly orphanedReferenceRegistry: OrphanedReferenceRegistry,
  ) {}

  public create(orphanedTypes: (Function | object)[]): GraphQLNamedType[] {
    const types: (Function | object | string)[] = [
      ...(orphanedTypes || []),
      ...this.orphanedReferenceRegistry.getAll(),
    ];

    if (types.length === 0) {
      return [];
    }
    const interfaceTypeDefs =
      this.typeDefinitionsStorage.getAllInterfaceDefinitions();
    const objectTypeDefs =
      this.typeDefinitionsStorage.getAllObjectTypeDefinitions();
    const inputTypeDefs =
      this.typeDefinitionsStorage.getAllInputTypeDefinitions();
    const classTypeDefs = [
      ...interfaceTypeDefs,
      ...objectTypeDefs,
      ...inputTypeDefs,
    ];

    // An interface referenced by its name (for example `@Query(() => 'Node')`)
    // brings its implementations into the schema like one referenced by class.
    // As in "TypeDefinitionsStorage", a name never denotes an abstract type.
    interfaceTypeDefs
      .filter((item) => !item.isAbstract && types.includes(item.type.name))
      .forEach((item) => types.push(item.target));

    const enumTypeDefs =
      this.typeDefinitionsStorage.getAllEnumTypeDefinitions();

    return [
      ...classTypeDefs
        .filter((item) => !item.isAbstract)
        .filter((item: ObjectTypeDefinition) => {
          const implementsReferencedInterface = this.getImplementedInterfaces(
            item,
          ).some((i) => types.includes(i));
          return types.includes(item.target) || implementsReferencedInterface;
        })
        .map(({ type }) => type),
      ...enumTypeDefs
        .filter((item) => types.includes(item.enumRef))
        .map(({ type }) => type),
    ];
  }

  /**
   * Returns the interfaces that the generated type implements: the ones that
   * the class lists and the ones it inherits from the types it extends (see
   * "generateInterfaces()" of the object type and interface factories).
   * Reads the definitions instead of calling "type.getInterfaces()", which
   * would resolve the interfaces of types that stay outside of the schema.
   */
  private getImplementedInterfaces(
    item: ObjectTypeDefinition | InterfaceTypeDefinition,
  ): Function[] {
    if (!item.interfaces) {
      // Input types implement no interfaces
      return [];
    }
    const interfaces: Function[] = [];
    let definition = item;
    while (definition) {
      interfaces.push(...getInterfacesArray(definition.interfaces));
      const parent = Object.getPrototypeOf(definition.target);
      definition =
        this.typeDefinitionsStorage.getObjectTypeByTarget(parent) ||
        this.typeDefinitionsStorage.getInterfaceByTarget(parent);
    }
    return interfaces;
  }
}
