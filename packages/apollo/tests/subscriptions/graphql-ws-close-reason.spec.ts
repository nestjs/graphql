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

const INTERNAL_MESSAGE = 'connection to db-internal.local:5432 refused';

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

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'development');
    // graphql-ws logs the errors that close a socket
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const createApp = async (options: Partial<ApolloDriverConfig> = {}) => {
    @Module({
      imports: [
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver,
          autoSchemaFile: true,
          subscriptions: { 'graphql-ws': true },
          ...options,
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
  };

  const subscribe = (query: string) => ({
    id: '1',
    type: 'subscribe',
    payload: { query },
  });

  // Fails outside of execution, so graphql-ws closes the socket
  const failingContext = () => {
    throw new Error(INTERNAL_MESSAGE);
  };

  it('should not send the error message as the close reason when "nodeEnv" is "production"', async () => {
    await createApp({ nodeEnv: 'production', context: failingContext });

    expect(await closeAfter(url, subscribe('{ hello }'))).toEqual({
      code: 4500,
      reason: 'Internal server error',
    });
  });

  it('should send the error message as the close reason outside of production', async () => {
    await createApp({ context: failingContext });

    expect(await closeAfter(url, subscribe('{ hello }'))).toEqual({
      code: 4500,
      reason: INTERNAL_MESSAGE,
    });
  });

  it('should close with a reason of at most 123 bytes when the error message is longer in UTF-8', async () => {
    // A syntax error echoes the string: under 124 characters, over 123 bytes,
    // and the 123rd byte falls inside an "é"
    await createApp();
    const { code, reason } = await closeAfter(
      url,
      subscribe(`{ "a${'é'.repeat(70)}" }`),
    );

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
