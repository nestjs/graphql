import { INestApplication } from '@nestjs/common';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ApplicationModule } from '../code-first-batch-federation/app.module.js';
import { referenceBatches } from '../code-first-batch-federation/users.resolver.js';

describe('Code-first - @BatchResolveReference', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [ApplicationModule],
    }).compile();

    app = module.createNestApplication(new FastifyAdapter());
    await app.init();
    referenceBatches.length = 0;
  });

  afterEach(async () => {
    await app?.close();
  });

  it('should resolve every representation of a type with a single call', async () => {
    const fastifyInstance = app.getHttpAdapter().getInstance();
    await fastifyInstance.ready();

    const response = await fastifyInstance.graphql(
      `
        query ($representations: [_Any!]!) {
          _entities(representations: $representations) {
            ... on User {
              id
              name
            }
          }
        }
      `,
      {},
      {
        representations: [
          { __typename: 'User', id: 'u2' },
          { __typename: 'User', id: 'u1' },
          { __typename: 'User', id: 'missing' },
        ],
      },
    );

    expect(response.data).toEqual({
      _entities: [
        { id: 'u2', name: 'Manuel' },
        { id: 'u1', name: 'Kamil' },
        null,
      ],
    });
    expect(referenceBatches).toEqual([['u2', 'u1', 'missing']]);
  });
  it('should batch the references whose type is resolved asynchronously', async () => {
    const fastifyInstance = app.getHttpAdapter().getInstance();
    await fastifyInstance.ready();

    const response = await fastifyInstance.graphql(
      `
        query ($representations: [_Any!]!) {
          _entities(representations: $representations) {
            ... on User {
              id
              name
            }
          }
        }
      `,
      {},
      {
        representations: [
          { __typename: 'Account', id: 'u1' },
          { __typename: 'Account', id: 'u2' },
        ],
      },
    );

    expect(response.data).toEqual({
      _entities: [
        { id: 'u1', name: 'Kamil' },
        { id: 'u2', name: 'Manuel' },
      ],
    });
    expect(referenceBatches).toEqual([['u1', 'u2']]);
  });
});
