import { INestApplication, Module } from '@nestjs/common';
import { GraphQLModule, Query, Resolver } from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import WebSocket from 'ws';
import {
  ApolloDriver,
  ApolloDriverConfig,
  ApolloFederationDriver,
} from '../../lib/index.js';

@Resolver()
class AppResolver {
  @Query(() => String)
  hello(): string {
    return 'world';
  }
}

/**
 * Connects over the graphql-ws protocol, sends `message` once the connection
 * is acknowledged and resolves with the close code and reason.
 */
const closeAfter = (url: string, message: Record<string, unknown>) =>
  new Promise<{ code: number; reason: string }>((resolve, reject) => {
    const socket = new WebSocket(url, 'graphql-transport-ws');
    socket.on('error', reject);
    socket.on('open', () =>
      socket.send(JSON.stringify({ type: 'connection_init' })),
    );
    socket.on('message', (data) => {
      if (JSON.parse(String(data)).type === 'connection_ack') {
        socket.send(JSON.stringify(message));
      }
    });
    socket.on('close', (code, reason) =>
      resolve({ code, reason: String(reason) }),
    );
  });

describe.each([
  ['ApolloDriver', ApolloDriver],
  ['ApolloFederationDriver', ApolloFederationDriver],
])('graphql-ws close reason (%s)', (_, driver) => {
  let app: INestApplication;
  let url: string;

  beforeEach(async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    @Module({
      imports: [
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver,
          autoSchemaFile: true,
          subscriptions: { 'graphql-ws': true },
        }),
      ],
      providers: [AppResolver],
    })
    class AppModule {}

    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    url = `ws://127.0.0.1:${app.getHttpServer().address().port}/graphql`;
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('should close with a reason of at most 123 bytes when the error message is longer in UTF-8', async () => {
    // A syntax error echoes the string: under 124 characters, over 123 bytes,
    // and the 123rd byte falls inside an "é"
    const { code, reason } = await closeAfter(url, {
      id: '1',
      type: 'subscribe',
      payload: { query: `{ "a${'é'.repeat(70)}" }` },
    });

    expect(code).toBe(4500);
    expect(reason).toBe(
      `Syntax Error: Expected Name, found String "a${'é'.repeat(39)}`,
    );
    expect(Buffer.byteLength(reason)).toBe(122);

    // The server is still up
    await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ hello }' })
      .expect(200, { data: { hello: 'world' } });
  });
});
