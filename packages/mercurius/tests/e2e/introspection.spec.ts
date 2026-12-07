import { INestApplication, Module } from '@nestjs/common';
import { GraphQLModule, Query, Resolver, Subscription } from '@nestjs/graphql';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { GraphQLError, ValidationRule } from 'graphql';
import { createMercuriusTestClient } from 'mercurius-integration-testing';
import request from 'supertest';
import { MercuriusDriver, MercuriusDriverConfig } from '../../lib/index.js';

const typeDefs = `
  type Query {
    health: String
  }

  type Tick {
    query: Query
  }

  type Subscription {
    tick: Tick
  }
`;

@Resolver()
class HealthResolver {
  @Query()
  health() {
    return 'up';
  }

  @Subscription()
  async *tick() {
    yield { tick: { query: {} } };
  }
}

const NoHealthRule: ValidationRule = (context) => ({
  Field(node) {
    if (node.name.value === 'health') {
      context.reportError(new GraphQLError('No health', { nodes: [node] }));
    }
  },
});

const introspectionQueries = [
  '{ __schema { queryType { name } } }',
  '{ __type(name: "Query") { name } }',
];

describe('Introspection (MercuriusDriver)', () => {
  let app: INestApplication;
  const nodeEnv = process.env.NODE_ENV;

  async function createApp(options: MercuriusDriverConfig) {
    @Module({
      imports: [
        GraphQLModule.forRoot<MercuriusDriverConfig>({
          driver: MercuriusDriver,
          typeDefs,
          subscription: true,
          ...options,
        }),
      ],
      providers: [HealthResolver],
    })
    class AppModule {}

    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication(new FastifyAdapter());
    await app.listen(0);
  }

  function post(query: string) {
    return request(app.getHttpServer()).post('/graphql').send({ query });
  }

  async function expectIntrospection(allowed: boolean) {
    for (const query of introspectionQueries) {
      const res = await post(query);
      if (allowed) {
        expect(res.body.errors).toBeUndefined();
        expect(res.body.data).toBeTruthy();
      } else {
        expect(res.body.data ?? null).toBeNull();
        expect(res.body.errors[0].message).toContain(
          'GraphQL introspection has been disabled',
        );
      }
    }
    await post('{ health __typename }').expect(200, {
      data: { health: 'up', __typename: 'Query' },
    });
  }

  afterEach(async () => {
    process.env.NODE_ENV = nodeEnv;
    await app.close();
  });

  it('should allow introspection by default', async () => {
    process.env.NODE_ENV = 'development';
    await createApp({});
    await expectIntrospection(true);
  });

  it('should refuse introspection when "introspection" is false', async () => {
    await createApp({ introspection: false });
    await expectIntrospection(false);
  });

  it('should allow introspection by default in production', async () => {
    process.env.NODE_ENV = 'production';
    await createApp({});
    await expectIntrospection(true);
  });

  it('should refuse introspection in production when "introspection" is false', async () => {
    process.env.NODE_ENV = 'production';
    await createApp({ introspection: false });
    await expectIntrospection(false);
  });

  it.each([
    ['an array', { validationRules: [NoHealthRule] }],
    ['a function', { validationRules: () => [NoHealthRule], cache: false }],
  ])(
    'should keep the "validationRules" given as %s',
    async (_, options: MercuriusDriverConfig) => {
      await createApp({ introspection: false, ...options });

      for (const query of introspectionQueries) {
        const res = await post(query);
        expect(res.body.data ?? null).toBeNull();
      }
      const res = await post('{ health }');
      expect(res.body.data ?? null).toBeNull();
      expect(res.body.errors[0].message).toBe('No health');
    },
  );

  it('should refuse introspection when "validationRules" is false', async () => {
    await createApp({
      introspection: false,
      validationRules: false as unknown as [],
    });
    await expectIntrospection(false);
  });

  it.each([
    [false, false],
    [true, true],
  ])(
    'should apply "introspection: %s" to subscriptions over WebSocket',
    async (introspection, allowed) => {
      await createApp({ introspection });

      const response = await new Promise<any>((resolve, reject) => {
        createMercuriusTestClient(app.getHttpAdapter().getInstance())
          .subscribe({
            query:
              'subscription { tick { query { health __schema { queryType { name } } } } }',
            onData: resolve,
          })
          .catch(reject);
      });

      if (allowed) {
        expect(response.errors).toBeUndefined();
        expect(response.data.tick.query).toEqual({
          health: 'up',
          __schema: { queryType: { name: 'Query' } },
        });
      } else {
        expect(response.data ?? null).toBeNull();
        expect(response.errors).toHaveLength(1);
      }
    },
  );
});
