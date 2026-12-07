import { INestApplication } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApolloGatewayDriver } from '../../lib/drivers/index.js';
import { getSupergraphSdl } from '../graphql-federation/gateway/supergraph-sdl.js';
import { AppModule as PostsModule } from '../graphql-federation/posts-service/federation-posts.module.js';
import { AppModule as UsersModule } from '../graphql-federation/users-service/federation-users.module.js';

describe('GraphQL Gateway', () => {
  let postsApp: INestApplication;
  let usersApp: INestApplication;
  let gatewayApp: INestApplication;

  beforeEach(async () => {
    const usersModule = await Test.createTestingModule({
      imports: [UsersModule],
    }).compile();

    usersApp = usersModule.createNestApplication();
    await usersApp.listen(0);
    const usersPort = usersApp.getHttpServer().address().port;

    const postsModule = await Test.createTestingModule({
      imports: [PostsModule],
    }).compile();

    postsApp = postsModule.createNestApplication();
    await postsApp.listen(0);
    const postsPort = postsApp.getHttpServer().address().port;

    const gatewayModule = await Test.createTestingModule({
      imports: [
        GraphQLModule.forRoot({
          driver: ApolloGatewayDriver,
          gateway: {
            includeStacktraceInErrorResponses: false,
            supergraphSdl: getSupergraphSdl(usersPort, postsPort),
          },
        }),
      ],
    }).compile();

    gatewayApp = gatewayModule.createNestApplication();
    await gatewayApp.init();
  });

  it(`should run lookup across boundaries`, () => {
    return request(gatewayApp.getHttpServer())
      .post('/graphql')
      .send({
        operationName: null,
        variables: {},
        query: `
        {
          getPosts {
            id,
            title,
            body,
            user {
              id,
              name,
            }
          }
        }`,
      })
      .expect(200, {
        data: {
          getPosts: [
            {
              id: '1',
              title: 'HELLO WORLD',
              body: 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.',
              user: {
                id: '5',
                name: 'GraphQL',
              },
            },
          ],
        },
      });
  });

  it(`should run reverse lookup across boundaries`, () => {
    return request(gatewayApp.getHttpServer())
      .post('/graphql')
      .send({
        operationName: null,
        variables: {},
        query: `
        {
          getUser(id: "5") {
            id,
            name,
            posts {
              id,
              title,
              body,
            }
          }
        }`,
      })
      .expect(200, {
        data: {
          getUser: {
            id: '5',
            name: 'GraphQL',
            posts: [
              {
                id: '1',
                title: 'HELLO WORLD',
                body: 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.',
              },
            ],
          },
        },
      });
  }, 15000);

  it(`should not run a mutation sent over GET with an empty operation name`, async () => {
    // Apollo Server resolves no operation for an empty `operationName`, so
    // it cannot refuse the mutation over GET, while the gateway would take
    // it for an absent one and run the document's only operation.
    await request(gatewayApp.getHttpServer())
      .get('/graphql')
      .query({
        operationName: '',
        query: 'mutation { publishPost(id: "1", publishDate: 500) { id } }',
      })
      .set('apollo-require-preflight', 'true')
      .expect(400)
      .expect((res) => {
        expect(res.body.data).toBeUndefined();
        expect(res.body.errors?.[0]?.message).toBe(
          'Unknown operation named "".',
        );
      });
    await request(gatewayApp.getHttpServer())
      .post('/graphql')
      .send({ query: '{ getPosts { id publishDate } }' })
      .expect((res) => {
        expect(res.body.data.getPosts).toEqual([{ id: '1', publishDate: 0 }]);
      });
  });

  it(`should return complete options`, () => {
    const graphql = gatewayApp.get(GraphQLModule);

    expect(graphql.completeOptions).toHaveProperty('schema', null);
  });

  afterEach(async () => {
    await postsApp.close();
    await usersApp.close();
    await gatewayApp.close();
  });
});
