import { loadPackageSync } from '@nestjs/common/utils/load-package.util.js';
import { BuildFederatedSchemaOptions, transformSchema } from '@nestjs/graphql';
import { GraphQLSchema, isObjectType } from 'graphql';
import { createRequire } from 'module';
import { printSubgraphSdl } from './print-subgraph-sdl.util.js';

const nodeRequire = createRequire(import.meta.url);

export function buildMercuriusFederatedSchema({
  typeDefs,
  resolvers,
}: BuildFederatedSchemaOptions) {
  const { buildSubgraphSchema } = loadPackageSync(
    '@apollo/subgraph',
    'MercuriusFederation',
    () => nodeRequire('@apollo/subgraph'),
  );
  let executableSchema: GraphQLSchema = buildSubgraphSchema([
    { typeDefs, resolvers },
  ]);

  // The type definitions don't change afterwards, so the SDL is printed once
  // instead of every time the `_service` field is resolved
  const sdl = printSubgraphSdl(typeDefs)
    .replace('type Query {', 'type Query @extends {')
    .replace('type Mutation {', 'type Mutation @extends {')
    .replace('type Subscription {', 'type Subscription @extends {');

  const subscriptionResolvers = resolvers.Subscription;
  executableSchema = transformSchema(executableSchema, (type) => {
    if (isObjectType(type)) {
      const isSubscription = type.name === 'Subscription';
      for (const [key, value] of Object.entries(type.getFields())) {
        if (isSubscription && subscriptionResolvers) {
          const resolver = subscriptionResolvers[key];
          if (resolver && !value.subscribe) {
            value.subscribe = resolver.subscribe;
          }
        } else if (key === '_service') {
          // Workaround for https://github.com/mercurius-js/mercurius/issues/273
          value.resolve = function resolve() {
            return { sdl };
          };
        }
      }
    }
    return type;
  });

  return executableSchema;
}
