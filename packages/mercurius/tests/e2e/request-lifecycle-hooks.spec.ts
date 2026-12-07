import { INestApplication, Module } from '@nestjs/common';
import {
  GraphQLModule,
  Query,
  Resolver,
  ResolverDecoratorHost,
  Subscription,
} from '@nestjs/graphql';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { GraphQLError } from 'graphql';
import request from 'supertest';
import { MercuriusDriver, MercuriusDriverConfig } from '../../lib/index.js';
import { ApplicationModule } from '../hooks/base/hooks.module';
import { CatsModule } from '../hooks/cats/cats.module';

const query =
  'query GetAnimalName($skip: Boolean!) { getAnimalName @skip(if: $skip) }';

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

    app = module.createNestApplication(new FastifyAdapter());

    const resolverDecoratorHost = app.get(ResolverDecoratorHost);
    resolverDecoratorHost.setOnRequestStartHook((ctx) => {
      startCalls.push(ctx);
      return { startedAt: 1 };
    });
    resolverDecoratorHost.setOnRequestEndHook((ctx) => {
      endCalls.push(ctx);
    });

    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  it('should call the start/end hooks once per operation', async () => {
    await request(app.getHttpServer())
      .post('/graphql')
      .send({
        operationName: 'GetAnimalName',
        variables: {},
        query: 'query GetAnimalName { getAnimalName }',
      })
      .expect(200, { data: { getAnimalName: 'cat' } });

    expect(startCalls.length).toEqual(1);
    expect(endCalls.length).toEqual(1);

    expect(startCalls[0].query).toContain('getAnimalName');
    expect(startCalls[0].operationName).toEqual('GetAnimalName');
    expect(startCalls[0].variables).toEqual({});
    expect(startCalls[0].context).toBeDefined();

    expect(endCalls[0].operationName).toEqual('GetAnimalName');
    expect(endCalls[0].errors).toBeUndefined();
    expect(endCalls[0].state).toEqual({ startedAt: 1 });
  });

  it('should pass the operation name and variables of a GET request', async () => {
    await request(app.getHttpServer())
      .get('/graphql')
      .query({
        operationName: 'GetAnimalName',
        variables: JSON.stringify({ skip: false }),
        query,
      })
      .expect(200, { data: { getAnimalName: 'cat' } });

    expect(startCalls.length).toEqual(1);
    expect(startCalls[0].query).toEqual(query);
    expect(startCalls[0].operationName).toEqual('GetAnimalName');
    expect(startCalls[0].variables).toEqual({ skip: false });

    expect(endCalls[0].operationName).toEqual('GetAnimalName');
    expect(endCalls[0].variables).toEqual({ skip: false });
  });

  it('should pass the variables of a GET request that Mercurius parses after a byte order mark', async () => {
    await request(app.getHttpServer())
      .get('/graphql')
      .query({ variables: '\uFEFF' + JSON.stringify({ skip: true }), query })
      .expect(200, { data: {} });

    expect(startCalls.length).toEqual(1);
    expect(startCalls[0].variables).toEqual({ skip: true });
  });

  it('should await an async start hook and fail the operation when it rejects', async () => {
    const resolverDecoratorHost = app.get(ResolverDecoratorHost);
    resolverDecoratorHost.setOnRequestStartHook(async () => ({ startedAt: 2 }));
    await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getAnimalName }' });
    expect(endCalls[0].state).toEqual({ startedAt: 2 });

    resolverDecoratorHost.setOnRequestStartHook(async () => {
      throw new Error('hook failed');
    });
    const response = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getAnimalName }' });
    expect(response.body.data ?? null).toBeNull();
    expect(response.body.errors?.length).toBeGreaterThan(0);
  });

  it.each([
    ['a syntax error', { query: '{' }],
    ['a validation error', { query: '{ unknownField }' }],
    [
      'a variable error',
      {
        query: 'query ($if: Boolean!) { getAnimalName @include(if: $if) }',
        variables: {},
      },
    ],
  ])(
    'should call the end hook for an operation refused for %s',
    async (_, body) => {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .send(body);
      expect(response.body.errors?.length).toBeGreaterThan(0);

      expect(startCalls.length).toEqual(1);
      expect(endCalls.length).toEqual(1);
      expect(endCalls[0].errors?.length).toBeGreaterThan(0);
      expect(endCalls[0].state).toEqual({ startedAt: 1 });
    },
  );

  it('should call the end hook once for a validation error served from the cache', async () => {
    for (let i = 0; i < 2; i++) {
      await request(app.getHttpServer())
        .post('/graphql')
        .send({ query: '{ unknownField }' });
    }
    expect(startCalls.length).toEqual(2);
    expect(endCalls.length).toEqual(2);
  });

  it('should call the end hook when a "preExecution" hook fails', async () => {
    const fastify = app.getHttpAdapter().getInstance();
    fastify.graphql.addHook('preExecution', async () => {
      throw new Error('refused');
    });

    const response = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getAnimalName }' });
    expect(response.body.errors?.length).toBeGreaterThan(0);

    expect(startCalls.length).toEqual(1);
    expect(endCalls.length).toEqual(1);
    expect(endCalls[0].errors[0]).toBeInstanceOf(GraphQLError);
    expect(endCalls[0].errors[0].message).toEqual('refused');
  });

  it('should call the end hook when "app.graphql()" rejects', async () => {
    const fastify = app.getHttpAdapter().getInstance();

    await expect(fastify.graphql('{ unknownField }')).rejects.toThrow();
    expect(endCalls.length).toEqual(1);
    expect(endCalls[0].errors?.length).toBeGreaterThan(0);

    await expect(fastify.graphql('{ getAnimalName }')).resolves.toEqual({
      data: { getAnimalName: 'cat' },
    });
    expect(startCalls.length).toEqual(2);
    expect(endCalls.length).toEqual(2);
    expect(endCalls[1].errors).toBeUndefined();
  });

  it('should keep the error of a refused operation when the end hook throws', async () => {
    app.get(ResolverDecoratorHost).setOnRequestEndHook(() => {
      throw new Error('end hook failed');
    });
    const fastify = app.getHttpAdapter().getInstance();

    await expect(fastify.graphql('{ unknownField }')).rejects.toMatchObject({
      errors: [
        expect.objectContaining({
          message: expect.stringContaining('unknownField'),
        }),
      ],
    });
  });

  afterEach(async () => {
    await app.close();
  });
});

describe('Request lifecycle hooks (subscription over HTTP)', () => {
  @Resolver()
  class TicksResolver {
    @Query(() => String)
    hello() {
      return 'hello';
    }

    @Subscription(() => String)
    tick() {
      throw new Error('Not reached over HTTP');
    }
  }

  @Module({
    imports: [
      GraphQLModule.forRoot<MercuriusDriverConfig>({
        driver: MercuriusDriver,
        autoSchemaFile: true,
        subscription: true,
      }),
    ],
    providers: [TicksResolver],
  })
  class SubscriptionModule {}

  let app: INestApplication;
  let startCalls: any[];
  let endCalls: any[];

  beforeEach(async () => {
    startCalls = [];
    endCalls = [];

    const module = await Test.createTestingModule({
      imports: [SubscriptionModule],
    }).compile();

    app = module.createNestApplication(new FastifyAdapter());
    const resolverDecoratorHost = app.get(ResolverDecoratorHost);
    resolverDecoratorHost.setOnRequestStartHook((ctx) => {
      startCalls.push(ctx);
    });
    resolverDecoratorHost.setOnRequestEndHook((ctx) => {
      endCalls.push(ctx);
    });

    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  it('should call the start and end hooks once for a refused subscription', async () => {
    const response = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: 'subscription { tick }' });
    expect(response.body.errors?.length).toBeGreaterThan(0);

    expect(startCalls.length).toEqual(1);
    expect(endCalls.length).toEqual(1);
    expect(endCalls[0].errors?.length).toBeGreaterThan(0);
  });

  afterEach(async () => {
    await app.close();
  });
});

describe('Request lifecycle hooks (batched queries)', () => {
  @Module({
    imports: [
      CatsModule,
      GraphQLModule.forRoot<MercuriusDriverConfig>({
        driver: MercuriusDriver,
        autoSchemaFile: true,
        allowBatchedQueries: true,
      }),
    ],
  })
  class BatchedQueriesModule {}

  let app: INestApplication;
  let startCalls: any[];

  beforeEach(async () => {
    startCalls = [];

    const module = await Test.createTestingModule({
      imports: [BatchedQueriesModule],
    }).compile();

    app = module.createNestApplication(new FastifyAdapter());
    app.get(ResolverDecoratorHost).setOnRequestStartHook((ctx) => {
      startCalls.push(ctx);
    });

    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  it('should pass the operation name and variables of each operation', async () => {
    await request(app.getHttpServer())
      .post('/graphql')
      .send([
        { operationName: 'GetAnimalName', variables: { skip: false }, query },
        { operationName: 'GetAnimalName', variables: { skip: true }, query },
      ])
      .expect(200, [{ data: { getAnimalName: 'cat' } }, { data: {} }]);

    expect(startCalls.length).toEqual(2);
    expect(
      startCalls.map(({ operationName, variables }) => ({
        operationName,
        variables,
      })),
    ).toEqual([
      { operationName: 'GetAnimalName', variables: { skip: false } },
      { operationName: 'GetAnimalName', variables: { skip: true } },
    ]);
  });

  it('should pass them when the batch holds a single operation', async () => {
    await request(app.getHttpServer())
      .post('/graphql')
      .send([
        { operationName: 'GetAnimalName', variables: { skip: false }, query },
      ])
      .expect(200, [{ data: { getAnimalName: 'cat' } }]);

    expect(startCalls.length).toEqual(1);
    expect(startCalls[0].operationName).toEqual('GetAnimalName');
    expect(startCalls[0].variables).toEqual({ skip: false });
  });

  afterEach(async () => {
    await app.close();
  });
});
