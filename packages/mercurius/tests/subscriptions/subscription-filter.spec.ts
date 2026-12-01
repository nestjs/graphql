import { INestApplication, Module } from '@nestjs/common';
import {
  Args,
  GraphQLModule,
  Query,
  Resolver,
  Subscription,
} from '@nestjs/graphql';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { PubSub } from 'graphql-subscriptions';
import { gql } from 'graphql-tag';
import { createMercuriusTestClient } from 'mercurius-integration-testing';
import { EventEmitter } from 'stream';
import { MercuriusDriverConfig } from '../../lib/index.js';
import { MercuriusDriver } from '../../lib/drivers/index.js';

const eventEmitter = new EventEmitter();
const pubSub = new PubSub({ eventEmitter });
const filter = vi.fn(
  (payload: { room: string }, variables: { room: string }) =>
    payload.room === variables.room,
);

@Resolver()
class MessagesResolver {
  @Query(() => String)
  hello() {
    return 'Hello!';
  }

  @Subscription(() => String, { filter })
  newMessage(@Args('room') _room: string) {
    return pubSub.asyncIterableIterator('newMessage');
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
  providers: [MessagesResolver],
})
class AppModule {}

const subscriptionQuery = gql`
  subscription ($room: String!) {
    newMessage(room: $room)
  }
`;

describe('Subscriptions with a "filter" option', () => {
  let app: INestApplication;

  beforeEach(async () => {
    filter.mockClear();
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication(new FastifyAdapter());
    await app.listen(0);
  });

  afterEach(async () => {
    await app.close();
  });

  it('should only receive the events accepted by the filter', async () => {
    const onData = vi.fn();
    const testClient = createMercuriusTestClient(
      app.getHttpAdapter().getInstance(),
    );
    const subscription = await testClient.subscribe({
      query: subscriptionQuery,
      variables: { room: 'nest' },
      onData,
    });
    await vi.waitFor(() =>
      expect(eventEmitter.listenerCount('newMessage')).toBe(1),
    );

    await pubSub.publish('newMessage', { room: 'other', newMessage: 'skip' });
    await pubSub.publish('newMessage', { room: 'nest', newMessage: 'Hello' });

    await vi.waitFor(() => expect(onData).toHaveBeenCalledTimes(1));
    expect(onData).toHaveBeenCalledWith({ data: { newMessage: 'Hello' } });
    subscription.unsubscribe();
  });

  it('should close the event stream of a client that left before an event passed the filter', async () => {
    const testClient = createMercuriusTestClient(
      app.getHttpAdapter().getInstance(),
    );
    const subscription = await testClient.subscribe({
      query: subscriptionQuery,
      variables: { room: 'nest' },
      onData: () => {},
    });
    await vi.waitFor(() =>
      expect(eventEmitter.listenerCount('newMessage')).toBe(1),
    );

    subscription.unsubscribe();

    await vi.waitFor(() =>
      expect(eventEmitter.listenerCount('newMessage')).toBe(0),
    );
    await pubSub.publish('newMessage', { room: 'other', newMessage: 'skip' });
    expect(filter).not.toHaveBeenCalled();
  });
});
