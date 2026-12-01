import {
  INestApplication,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestMiddleware,
  NestModule,
  UnauthorizedException,
} from '@nestjs/common';
import { GraphQLModule, Query, Resolver } from '@nestjs/graphql';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  ApolloDriver,
  ApolloDriverConfig,
  ApolloFederationDriver,
} from '../../lib/index.js';

@Injectable()
class ApiKeyMiddleware implements NestMiddleware {
  use(req: any, _res: any, next: () => void) {
    if (req.headers['x-api-key'] !== 'secret') {
      throw new UnauthorizedException();
    }
    next();
  }
}

@Resolver()
class InvoicesResolver {
  @Query(() => String)
  invoice(): string {
    return 'invoice';
  }
}

describe.each([
  ['ApolloDriver', ApolloDriver],
  ['ApolloFederationDriver', ApolloFederationDriver],
])('GraphQL endpoint path with route parameters (%s)', (_, driver) => {
  describe.each<[string, string, ApolloDriverConfig]>([
    ['the global prefix', 'tenants/:tenant', { useGlobalPrefix: true }],
    ['the "path" option', '', { path: '/tenants/:tenant/graphql' }],
  ])('Fastify adapter, parameter in %s', (_, globalPrefix, options) => {
    let app: INestApplication;

    beforeEach(async () => {
      @Module({
        imports: [
          GraphQLModule.forRoot<ApolloDriverConfig>({
            driver,
            autoSchemaFile: true,
            ...options,
          }),
        ],
        providers: [InvoicesResolver],
      })
      class ApiKeyModule implements NestModule {
        configure(consumer: MiddlewareConsumer) {
          consumer
            .apply(ApiKeyMiddleware)
            .forRoutes(globalPrefix ? 'graphql' : 'tenants/:tenant/graphql');
        }
      }

      const module = await Test.createTestingModule({
        imports: [ApiKeyModule],
      }).compile();

      app = module.createNestApplication(new FastifyAdapter());
      if (globalPrefix) {
        app.setGlobalPrefix(globalPrefix);
      }
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
    });

    afterEach(async () => {
      await app.close();
    });

    const query = (path: string) =>
      request(app.getHttpServer()).post(path).send({ query: '{ invoice }' });

    it('should run the middleware bound to the endpoint path', async () => {
      await query('/tenants/acme/graphql').expect(401);
      await query('/tenants/acme/graphql')
        .set('x-api-key', 'secret')
        .expect(200, { data: { invoice: 'invoice' } });
    });

    it('should not serve requests with an empty route parameter', async () => {
      await query('/tenants//graphql').expect(404);
      await query('/tenants//graphql').set('x-api-key', 'secret').expect(404);
      await request(app.getHttpServer())
        .get('/tenants//graphql')
        .query({ query: '{ invoice }' })
        .set('apollo-require-preflight', 'true')
        .expect(404);
    });
  });
});
