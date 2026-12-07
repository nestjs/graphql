import { Injectable } from '@nestjs/common';
import { GraphQLFieldConfigMap, GraphQLObjectType } from 'graphql';
import { BuildSchemaOptions } from '../../interfaces/index.js';
import { ResolverTypeMetadata } from '../metadata/resolver.metadata.js';
import { OrphanedReferenceRegistry } from '../services/orphaned-reference.registry.js';
import { ArgsFactory } from './args.factory.js';
import { AstDefinitionNodeFactory } from './ast-definition-node.factory.js';
import { OutputTypeFactory } from './output-type.factory.js';
import { MultipleFieldsWithSameNameError } from '../errors/multiple-fields-with-same-name.error.js';

export type FieldsFactory<T = any, U = any> = (
  handlers: ResolverTypeMetadata[],
  options: BuildSchemaOptions,
) => GraphQLFieldConfigMap<T, U>;

@Injectable()
export class RootTypeFactory {
  constructor(
    private readonly outputTypeFactory: OutputTypeFactory,
    private readonly argsFactory: ArgsFactory,
    private readonly astDefinitionNodeFactory: AstDefinitionNodeFactory,
    private readonly orphanedReferenceRegistry: OrphanedReferenceRegistry,
  ) {}

  public create(
    typeRefs: Function[],
    resolversMetadata: ResolverTypeMetadata[],
    objectTypeName: 'Subscription' | 'Mutation' | 'Query',
    options: BuildSchemaOptions,
    fieldsFactory: FieldsFactory = (handlers) =>
      this.generateFields(handlers, options, objectTypeName),
  ): GraphQLObjectType {
    const handlers = typeRefs
      ? resolversMetadata.filter((query) => typeRefs.includes(query.target))
      : resolversMetadata;

    if (handlers.length === 0) {
      return;
    }
    return new GraphQLObjectType({
      name: objectTypeName,
      fields: fieldsFactory(handlers, options),
    });
  }

  generateFields<T = any, U = any>(
    handlers: ResolverTypeMetadata[],
    options: BuildSchemaOptions,
    objectTypeName: string,
  ): GraphQLFieldConfigMap<T, U> {
    const fieldConfigMap: GraphQLFieldConfigMap<T, U> = {};
    const declaringClassByKey = new Map<string, Function>();

    handlers
      .filter(
        (handler) =>
          !(handler.classMetadata && handler.classMetadata.isAbstract),
      )
      .forEach((handler) => {
        this.orphanedReferenceRegistry.addToRegistryIfOrphaned(
          handler.typeFn(),
        );

        const type = this.outputTypeFactory.create(
          handler.methodName,
          handler.typeFn(),
          options,
          handler.returnTypeOptions,
        );

        const key = handler.schemaName;

        if (fieldConfigMap[key] && options.noDuplicatedFields) {
          throw new MultipleFieldsWithSameNameError(key, objectTypeName);
        }
        // As at run time, the most derived declaration of a field wins,
        // whatever the order the handlers were registered in.
        const declaringClass = handler.declaredOn ?? handler.target;
        const keptClass = declaringClassByKey.get(key);
        if (keptClass && declaringClass.isPrototypeOf(keptClass)) {
          return;
        }
        declaringClassByKey.set(key, declaringClass);

        fieldConfigMap[key] = {
          type,
          args: this.argsFactory.create(handler.methodArgs, options),
          resolve: undefined,
          description: handler.description,
          deprecationReason: handler.deprecationReason,
          /**
           * AST node has to be manually created in order to define directives
           * (more on this topic here: https://github.com/graphql/graphql-js/issues/1343)
           */
          astNode: this.astDefinitionNodeFactory.createFieldNode(
            key,
            type,
            handler.directives,
          ),
          extensions: {
            complexity: handler.complexity,
            ...handler.extensions,
          },
        };
      });
    return fieldConfigMap;
  }
}
