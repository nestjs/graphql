import { INestApplication, Module } from '@nestjs/common';
import { GraphQLModule, ResolverDecoratorHost } from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { join } from 'path';
import request from 'supertest';
import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';
import { ApplicationModule } from '../graphql/app.module';
import { CatsModule } from '../graphql/cats/cats.module.js';

describe('Request lifecycle hooks', () => {
  let app: INestApplication;
  let startCalls: any[];
  let endCalls: any[];

  beforeEach(async () => {
    startCalls = [];
    endCalls = [];

    const module = await Test.createTestingModule({
      imports: [ApplicationModule],
    }).compile();

    app = module.createNestApplication();

    const resolverDecoratorHost = app.get(ResolverDecoratorHost);
    resolverDecoratorHost.setOnRequestStartHook((ctx) => {
      startCalls.push(ctx);
      return { startedAt: 1 };
    });
    resolverDecoratorHost.setOnRequestEndHook((ctx) => {
      endCalls.push(ctx);
    });

    await app.init();
  });

  it('should call the start/end hooks once per operation', async () => {
    await request(app.getHttpServer())
      .post('/graphql')
      .send({
        operationName: 'GetCats',
        variables: {},
        query: 'query GetCats { getCats { id } }',
      })
      .expect(200);

    expect(startCalls.length).toEqual(1);
    expect(endCalls.length).toEqual(1);

    expect(startCalls[0].query).toContain('getCats');
    expect(startCalls[0].operationName).toEqual('GetCats');
    expect(startCalls[0].variables).toEqual({});
    expect(startCalls[0].context).toBeDefined();

    expect(endCalls[0].operationName).toEqual('GetCats');
    expect(endCalls[0].errors).toBeUndefined();
    expect(endCalls[0].state).toEqual({ startedAt: 1 });
  });

  it('should expose errors in the end hook', async () => {
    await request(app.getHttpServer()).post('/graphql').send({
      operationName: 'GetCat',
      variables: {},
      query: 'query GetCat { cat(id: 1) { unknownField } }',
    });

    expect(endCalls.length).toEqual(1);
    expect(endCalls[0].errors?.length).toBeGreaterThan(0);
  });

  it('should await an async start hook and hand its result to the end hook', async () => {
    const resolverDecoratorHost = app.get(ResolverDecoratorHost);
    resolverDecoratorHost.setOnRequestStartHook(async () => ({ startedAt: 2 }));

    await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getCats { id } }' })
      .expect(200);

    expect(endCalls[0].state).toEqual({ startedAt: 2 });
  });

  it('should fail the operation when an async start hook rejects', async () => {
    const resolverDecoratorHost = app.get(ResolverDecoratorHost);
    resolverDecoratorHost.setOnRequestStartHook(async () => {
      throw new Error('hook failed');
    });

    const response = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getCats { id } }' });

    expect(response.body.data).toBeUndefined();
    expect(response.body.errors?.length).toBeGreaterThan(0);
  });

  describe('when the operation fails unexpectedly', () => {
    // Not a string: the lookup in the persisted queries cache throws
    const persistedQuery = { version: 1, sha256Hash: { toString: 1 } };

    it('should call the end hook', async () => {
      await request(app.getHttpServer())
        .post('/graphql')
        .send({ extensions: { persistedQuery } })
        .expect(500);

      expect(startCalls.length).toEqual(1);
      expect(endCalls.length).toEqual(1);
      expect(endCalls[0].errors?.length).toEqual(1);
      expect(endCalls[0].state).toEqual({ startedAt: 1 });
    });

    it('should not expose the error of a failing end hook', async () => {
      const resolverDecoratorHost = app.get(ResolverDecoratorHost);
      resolverDecoratorHost.setOnRequestEndHook((ctx) => {
        endCalls.push(ctx);
        throw new Error('hook failed');
      });

      const response = await request(app.getHttpServer())
        .post('/graphql')
        .send({ extensions: { persistedQuery } })
        .expect(500);

      expect(endCalls.length).toEqual(1);
      expect(response.body.errors[0].message).toEqual('Internal server error');
    });
  });

  afterEach(async () => {
    await app.close();
  });
});

describe('Request lifecycle hooks (failing plugin)', () => {
  const failWith = {
    didResolveSource: undefined as string | undefined,
    willSendResponse: undefined as string | undefined,
  };

  @Module({
    imports: [
      CatsModule,
      GraphQLModule.forRoot<ApolloDriverConfig>({
        driver: ApolloDriver,
        typePaths: [
          join(import.meta.dirname, '..', 'graphql', '**', '*.graphql'),
        ],
        plugins: [
          {
            async requestDidStart() {
              return {
                async didResolveSource() {
                  if (failWith.didResolveSource) {
                    throw new Error(failWith.didResolveSource);
                  }
                },
                async willSendResponse() {
                  if (failWith.willSendResponse) {
                    throw new Error(failWith.willSendResponse);
                  }
                },
              };
            },
          },
        ],
      }),
    ],
  })
  class FailingPluginModule {}

  let app: INestApplication;
  let startCalls: any[];
  let endCalls: any[];

  beforeEach(async () => {
    startCalls = [];
    endCalls = [];
    failWith.didResolveSource = undefined;
    failWith.willSendResponse = undefined;

    const module = await Test.createTestingModule({
      imports: [FailingPluginModule],
    }).compile();

    app = module.createNestApplication();

    const resolverDecoratorHost = app.get(ResolverDecoratorHost);
    resolverDecoratorHost.setOnRequestStartHook((ctx) => {
      startCalls.push(ctx);
      return { startedAt: 3 };
    });
    resolverDecoratorHost.setOnRequestEndHook((ctx) => {
      endCalls.push(ctx);
    });

    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should call the end hook once when another plugin fails the operation', async () => {
    failWith.didResolveSource = 'plugin failed';

    await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getCats { id } }' })
      .expect(500);

    expect(startCalls.length).toEqual(1);
    expect(endCalls.length).toEqual(1);
    expect(endCalls[0].errors?.[0].message).toEqual('plugin failed');
    expect(endCalls[0].state).toEqual({ startedAt: 3 });
  });

  it('should call the end hook once when sending the response fails', async () => {
    failWith.willSendResponse = 'plugin failed';

    await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getCats { id } }' })
      .expect(500);

    expect(startCalls.length).toEqual(1);
    expect(endCalls.length).toEqual(1);
  });
});
