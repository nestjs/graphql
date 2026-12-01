import { Injectable, Type } from '@nestjs/common';
import { GraphQLUnionType } from 'graphql';
import { ReturnTypeCannotBeResolvedError } from '../errors/return-type-cannot-be-resolved.error.js';
import { UnionMemberNotObjectTypeError } from '../errors/union-member-not-object-type.error.js';
import { UnionMetadata } from '../metadata/index.js';
import { TypeDefinitionsStorage } from '../storages/type-definitions.storage.js';
import { AstDefinitionNodeFactory } from './ast-definition-node.factory.js';
import { getMostDerivedType } from './interface-definition.factory.js';
import { ResolveTypeFactory } from './resolve-type.factory.js';

export interface UnionDefinition {
  id: symbol;
  type: GraphQLUnionType;
}

@Injectable()
export class UnionDefinitionFactory {
  constructor(
    private readonly resolveTypeFactory: ResolveTypeFactory,
    private readonly typeDefinitionsStorage: TypeDefinitionsStorage,
    private readonly astDefinitionNodeFactory: AstDefinitionNodeFactory,
  ) {}

  public create(metadata: UnionMetadata): UnionDefinition {
    const getObjectType = (item: Type<unknown>) => {
      const definition =
        this.typeDefinitionsStorage.getObjectTypeByTarget(item);
      if (!definition) {
        throw new UnionMemberNotObjectTypeError(metadata.name, item);
      }
      return definition.type;
    };
    const types = () => metadata.typesFn().map((item) => getObjectType(item));

    return {
      id: metadata.id,
      type: new GraphQLUnionType({
        name: metadata.name,
        description: metadata.description,
        types,
        resolveType: this.createResolveTypeFn(metadata),
        /**
         * AST node has to be manually created in order to define directives
         * (more on this topic here: https://github.com/graphql/graphql-js/issues/1343)
         */
        astNode: this.astDefinitionNodeFactory.createUnionTypeNode(
          metadata.name,
          metadata.directives,
        ),
      }),
    };
  }

  private createResolveTypeFn(metadata: UnionMetadata) {
    // The types of this schema, which stay readable at run time after the
    // storage is cleared to generate another schema.
    const generatedObjectTypes =
      this.typeDefinitionsStorage.getGeneratedObjectTypes();
    return metadata.resolveType
      ? this.resolveTypeFactory.getResolveTypeFunction(metadata.resolveType)
      : (instance: any) => {
          const target = getMostDerivedType(instance, metadata.typesFn());

          if (!target) {
            if (Reflect.has(instance, '__typename')) {
              return instance.__typename;
            }
            throw new ReturnTypeCannotBeResolvedError(metadata.name);
          }
          return generatedObjectTypes.getName(target);
        };
  }
}
