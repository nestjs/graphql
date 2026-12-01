import { PubSub } from 'graphql-subscriptions';
import { EventEmitter } from 'stream';
import { createAsyncIterator } from '../../lib/utils/async-iterator.util.js';

describe('createAsyncIterator', () => {
  let eventEmitter: EventEmitter;
  let pubSub: PubSub;

  beforeEach(() => {
    eventEmitter = new EventEmitter();
    pubSub = new PubSub({ eventEmitter });
  });

  it('should pass on the events accepted by the filter', async () => {
    const iterator = createAsyncIterator<number>(
      pubSub.asyncIterableIterator('event'),
      (value) => value % 2 === 0,
      () => {},
    );
    const next = iterator.next();
    await pubSub.publish('event', 1);
    await pubSub.publish('event', 2);

    await expect(next).resolves.toEqual({ done: false, value: 2 });
  });

  it('should report the error and skip the event when the filter fails', async () => {
    const onError = vi.fn();
    const error = new Error('filter failed');
    const iterator = createAsyncIterator<number>(
      pubSub.asyncIterableIterator('event'),
      async (value) => {
        if (value === 1) {
          throw error;
        }
        return true;
      },
      onError,
    );
    const next = iterator.next();
    await pubSub.publish('event', 1);
    await pubSub.publish('event', 2);

    await expect(next).resolves.toEqual({ done: false, value: 2 });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error);
  });

  it('should close the source while waiting for an event that passes the filter', async () => {
    const filter = vi.fn(() => false);
    const iterator = createAsyncIterator(
      pubSub.asyncIterableIterator('event'),
      filter,
      () => {},
    );
    const next = iterator.next();
    await pubSub.publish('event', 1);
    await vi.waitFor(() => expect(filter).toHaveBeenCalledTimes(1));
    expect(eventEmitter.listenerCount('event')).toBe(1);

    await expect(iterator.return()).resolves.toEqual({
      done: true,
      value: undefined,
    });
    await expect(next).resolves.toEqual({ done: true, value: undefined });
    expect(eventEmitter.listenerCount('event')).toBe(0);

    await pubSub.publish('event', 2);
    expect(filter).toHaveBeenCalledTimes(1);
  });

  it('should not read the source again once closed while the filter is running', async () => {
    let releaseFilter: (accepted: boolean) => void;
    const source = pubSub.asyncIterableIterator<number>('event');
    const sourceNext = vi.spyOn(source, 'next');
    const iterator = createAsyncIterator(
      source,
      () => new Promise<boolean>((resolve) => (releaseFilter = resolve)),
      () => {},
    );
    const next = iterator.next();
    await pubSub.publish('event', 1);
    await vi.waitFor(() => expect(releaseFilter).toBeDefined());

    await iterator.return();
    releaseFilter(false);

    await expect(next).resolves.toEqual({ done: true, value: undefined });
    expect(sourceNext).toHaveBeenCalledTimes(1);
  });
});
