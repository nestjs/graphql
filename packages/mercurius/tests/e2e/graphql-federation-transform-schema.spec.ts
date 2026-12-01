import { MapperKind, mapSchema } from '@graphql-tools/utils';
import { INestApplication, Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { defaultFieldResolver, GraphQLSchema } from 'graphql';
import { join } from 'path';
import request from 'supertest';
import {
  MercuriusFederationDriver,
  MercuriusFederationDriverConfig,
} from '../../lib/index.js';
import { UsersModule } from '../graphql-federation/users-service/users/users.module.js';

// Lets only the gateway resolve the root fields ("_service" and "_entities" included)
function gatewayKeyTransformer(schema: GraphQLSchema) {
  return mapSchema(schema, {
    [MapperKind.ROOT_FIELD]: (fieldConfig) => {
      const { resolve = defaultFieldResolver } = fieldConfig;
      fieldConfig.resolve = (source, args, context, info) => {
        if (context.req.headers['x-gateway-key'] !== 'secret') {
          throw new Error('gateway only');
        }
        return resolve(source, args, context, info);
      };
      return fieldConfig;
    },
  });
}

@Module({
  imports: [
    GraphQLModule.forRoot<MercuriusFederationDriverConfig>({
      driver: MercuriusFederationDriver,
      typePaths: [
        join(
          import.meta.dirname,
          '../graphql-federation/users-service/**/*.graphql',
        ),
      ],
      transformSchema: gatewayKeyTransformer,
    }),
    UsersModule,
  ],
})
class AppModule {}

describe('GraphQL Federation (schema first) with "transformSchema"', () => {
  let app: INestApplication;

  const query = (source: string, gatewayKey = '') =>
    request(app.getHttpServer())
      .post('/graphql')
      .set('x-gateway-key', gatewayKey)
      .send({ query: source });

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should apply the "transformSchema" wrapper to the "_service" field', async () => {
    const res = await query('{ _service { sdl } }');
    expect(res.body.data).toBeNull();
    expect(res.body.errors).toEqual([
      expect.objectContaining({ message: 'gateway only' }),
    ]);
  });

  it('should still resolve the SDL of the type definitions', async () => {
    const res = await query('{ _service { sdl } }', 'secret');
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data._service.sdl).toContain(
      'type User @key(fields: "id")',
    );
    // Not the SDL "@apollo/subgraph" prints, which the Mercurius gateway doesn't support
    expect(res.body.data._service.sdl).toContain('extend type Query');
  });
});
