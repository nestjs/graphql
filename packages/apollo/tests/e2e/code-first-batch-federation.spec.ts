import { ApolloServer } from '@apollo/server';
import { INestApplication } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { gql } from 'graphql-tag';
import { ApolloFederationDriver } from '../../lib/index.js';
import { ApplicationModule } from '../code-first-batch-federation/app.module.js';
import { referenceBatches } from '../code-first-batch-federation/users.resolver.js';
import { expectSingleResult } from '../utils/assertion-utils.js';

describe('Code-first - @BatchResolveReference', () => {
  let app: INestApplication;
  let apolloClient: ApolloServer;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [ApplicationModule],
    }).compile();

    app = module.createNestApplication();
    await app.init();
    const graphqlModule =
      app.get<GraphQLModule<ApolloFederationDriver>>(GraphQLModule);
    apolloClient = graphqlModule.graphQlAdapter?.instance;
    referenceBatches.length = 0;
  });

  afterEach(async () => {
    await app?.close();
  });

  it('should resolve every representation of a type with a single call', async () => {
    const response = await apolloClient.executeOperation({
      query: gql`
        query ($representations: [_Any!]!) {
          _entities(representations: $representations) {
            ... on User {
              id
              name
            }
          }
        }
      `,
      variables: {
        representations: [
          { __typename: 'User', id: 'u2' },
          { __typename: 'User', id: 'u1' },
          { __typename: 'User', id: 'missing' },
        ],
      },
    });

    expectSingleResult(response).toEqual({
      _entities: [
        { id: 'u2', name: 'Manuel' },
        { id: 'u1', name: 'Kamil' },
        null,
      ],
    });
    expect(referenceBatches).toEqual([['u2', 'u1', 'missing']]);
  });
});
