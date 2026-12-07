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
  MercuriusDriver,
  MercuriusDriverConfig,
  MercuriusFederationDriver,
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
  ['MercuriusDriver', MercuriusDriver],
  ['MercuriusFederationDriver', MercuriusFederationDriver],
])('GraphQL endpoint path with route parameters (%s)', (_, driver) => {
  describe.each<[string, string, string, MercuriusDriverConfig]>([
    [
      'the global prefix',
      'tenants/:tenant',
      '/graphql',
      { useGlobalPrefix: true },
    ],
    ['the "path" option', '', '/graphql', { path: '/tenants/:tenant/graphql' }],
    ['the "prefix" option', '', '/graphql', { prefix: '/tenants/:tenant' }],
    [
      'the "prefix" option, with "/" as the path',
      '',
      '',
      { prefix: '/tenants/:tenant', path: '/' },
    ],
  ])('parameter in %s', (_, globalPrefix, path, options) => {
    let app: INestApplication;

    beforeEach(async () => {
      @Module({
        imports: [
          GraphQLModule.forRoot<MercuriusDriverConfig>({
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
            .forRoutes(globalPrefix ? path : `tenants/:tenant${path}`);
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

    const query = (tenant: string) =>
      request(app.getHttpServer())
        .post(`/tenants/${tenant}${path}`)
        .send({ query: '{ invoice }' });

    it('should run the middleware bound to the endpoint path', async () => {
      await query('acme').expect(401);
      await query('acme')
        .set('x-api-key', 'secret')
        .expect(200, { data: { invoice: 'invoice' } });
    });

    it('should not serve requests with an empty route parameter', async () => {
      await query('').expect(404);
      await query('').set('x-api-key', 'secret').expect(404);
      await request(app.getHttpServer())
        .get(`/tenants/${path}`)
        .query({ query: '{ invoice }' })
        .expect(404);
    });
  });
});
