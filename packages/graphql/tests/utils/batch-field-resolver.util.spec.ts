import { buildSchema, execute, parse, subscribe } from 'graphql';
import {
  createBatchFieldResolver,
  getSharedLoader,
  loadDataLoaderPackage,
  mapBatchResultToParents,
} from '../../lib/utils/batch-field-resolver.util.js';

describe('mapBatchResultToParents', () => {
  const parents = [{ id: 1 }, { id: 2 }];

  it('should look the parents up in a "Map" keyed by the parents themselves', () => {
    const result = new Map<object, string>([
      [parents[1], 'second'],
      [parents[0], 'first'],
    ]);
    expect(mapBatchResultToParents(result, parents, undefined, 'test')).toEqual(
      ['first', 'second'],
    );
  });

  it('should look the parents up by "keyBy" when it is given', () => {
    const result = new Map<number, string>([
      [1, 'first'],
      [2, 'second'],
    ]);
    expect(
      mapBatchResultToParents(
        result,
        parents,
        (parent: { id: number }) => parent.id,
        'test',
      ),
    ).toEqual(['first', 'second']);
  });

  it('should resolve parents missing from the "Map" to undefined', () => {
    const result = new Map<object, string>([[parents[0], 'first']]);
    expect(mapBatchResultToParents(result, parents, undefined, 'test')).toEqual(
      ['first', undefined],
    );
  });

  it('should pass an array of the expected length straight through', () => {
    const result = ['first', 'second'];
    expect(mapBatchResultToParents(result, parents, undefined, 'test')).toBe(
      result,
    );
  });

  it('should throw when the returned array does not hold one entry per parent', () => {
    expect(() =>
      mapBatchResultToParents(['first'], parents, undefined, 'test'),
    ).toThrow(/returned 1 value\(s\) for 2 parent\(s\)/);
  });

  it('should throw when the batch method returns neither a "Map" nor an array', () => {
    expect(() =>
      mapBatchResultToParents({ nope: true }, parents, undefined, 'test'),
    ).toThrow(/must return either a "Map"/);
  });

  it('should throw when the batch method returns nothing', () => {
    expect(() =>
      mapBatchResultToParents(undefined, parents, undefined, 'test'),
    ).toThrow(/Received "undefined"/);
  });
});

describe('createBatchFieldResolver', () => {
  const parents = [{ id: 1 }, { id: 2 }, { id: 3 }];

  beforeAll(async () => {
    // Makes the loaders be created synchronously, exactly as they are once the
    // schema has been built.
    await loadDataLoaderPackage();
  });

  it('should hand every parent of the same tick over to a single call', async () => {
    const batchFn = vi.fn((batchedParents: { id: number }[]) =>
      batchedParents.map((parent) => `value-${parent.id}`),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = {};

    const values = await Promise.all(
      parents.map((parent) => resolver(parent, {}, context, {})),
    );

    expect(values).toEqual(['value-1', 'value-2', 'value-3']);
    expect(batchFn).toHaveBeenCalledTimes(1);
    expect(batchFn.mock.calls[0][0]).toEqual(parents);
  });

  it('should forward the arguments, context and info of the batch', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const args = { first: 10 };
    const context = { requestId: 'abc' };
    const info = { fieldName: 'test' };

    await resolver(parents[0], args, context, info);

    expect(batchFn).toHaveBeenCalledWith([parents[0]], args, context, info);
  });

  it('should hand each batch the info of its own first parent', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const args = { first: 2 };
    const context = {};
    const topLevelInfo = { path: { key: 'small' } };
    const nestedInfo = { path: { key: 'characters' } };

    // Same context and arguments, so both batches go through the same loader.
    await resolver(parents[0], args, context, topLevelInfo);
    await resolver(parents[1], args, context, nestedInfo);

    expect(batchFn).toHaveBeenCalledTimes(2);
    expect(batchFn.mock.calls[0][3]).toBe(topLevelInfo);
    expect(batchFn.mock.calls[1][3]).toBe(nestedInfo);
  });

  it('should still memoize by the "cacheKeyFn" of the parent', async () => {
    const batchFn = vi.fn((batchedParents: { id: number }[]) =>
      batchedParents.map((parent) => `value-${parent.id}`),
    );
    const resolver = createBatchFieldResolver(batchFn, {
      name: 'test',
      dataLoader: { cacheKeyFn: (parent: { id: number }) => parent.id },
    });
    const context = {};

    const values = await Promise.all([
      resolver({ id: 1 }, {}, context, {}),
      resolver({ id: 1 }, {}, context, {}),
      resolver({ id: 2 }, {}, context, {}),
    ]);

    expect(values).toEqual(['value-1', 'value-1', 'value-2']);
    expect(batchFn.mock.calls[0][0]).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('should batch reference resolvers, which are called without arguments', async () => {
    const batchFn = vi.fn((references: unknown[]) =>
      references.map(() => 'entity'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = {};
    const info = {};

    // Apollo calls "__resolveReference(reference, context, info)".
    await Promise.all([
      resolver(parents[0], context, info),
      resolver(parents[1], context, info),
    ]);

    expect(batchFn).toHaveBeenCalledTimes(1);
    expect(batchFn).toHaveBeenCalledWith(
      [parents[0], parents[1]],
      undefined,
      context,
      info,
    );
  });

  it('should keep the loaders of separate requests apart', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });

    await Promise.all([
      resolver(parents[0], {}, {}, {}),
      resolver(parents[1], {}, {}, {}),
    ]);

    expect(batchFn).toHaveBeenCalledTimes(2);
  });

  it('should leave no visible trace on the context', async () => {
    const resolver = createBatchFieldResolver(
      (batchedParents: unknown[]) => batchedParents.map(() => 'value'),
      { name: 'test' },
    );
    const context = { user: 'abc' };

    await resolver(parents[0], {}, context, {});

    expect(Object.keys(context)).toEqual(['user']);
    expect(JSON.stringify(context)).toBe('{"user":"abc"}');
  });

  it('should still batch the calls of a frozen context, apart from other contexts', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = Object.freeze({});

    await Promise.all([
      resolver(parents[0], {}, context, {}),
      resolver(parents[1], {}, context, {}),
      resolver(parents[2], {}, Object.freeze({}), {}),
    ]);

    expect(batchFn).toHaveBeenCalledTimes(2);
    expect(batchFn.mock.calls[0][0]).toEqual([parents[0], parents[1]]);
  });

  it('should not batch parents requested with different arguments together', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = {};

    await Promise.all([
      resolver(parents[0], { locale: 'en' }, context, {}),
      resolver(parents[1], { locale: 'en' }, context, {}),
      resolver(parents[2], { locale: 'pt' }, context, {}),
    ]);

    expect(batchFn).toHaveBeenCalledTimes(2);
    expect(batchFn).toHaveBeenCalledWith(
      [parents[0], parents[1]],
      { locale: 'en' },
      context,
      {},
    );
    expect(batchFn).toHaveBeenCalledWith(
      [parents[2]],
      { locale: 'pt' },
      context,
      {},
    );
  });

  it('should memoize the value resolved for a given parent within a request', async () => {
    const batchFn = vi.fn((batchedParents: { id: number }[]) =>
      batchedParents.map((parent) => `value-${parent.id}`),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = {};

    const [first, second] = await Promise.all([
      resolver(parents[0], {}, context, {}),
      resolver(parents[0], {}, context, {}),
    ]);

    expect(first).toEqual('value-1');
    expect(second).toEqual('value-1');
    expect(batchFn.mock.calls[0][0]).toEqual([parents[0]]);
  });

  it('should forward the options to the underlying loader', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, {
      name: 'test',
      dataLoader: { maxBatchSize: 2 },
    });
    const context = {};

    await Promise.all(
      parents.map((parent) => resolver(parent, {}, context, {})),
    );

    expect(batchFn).toHaveBeenCalledTimes(2);
    expect(batchFn.mock.calls[0][0]).toEqual([parents[0], parents[1]]);
    expect(batchFn.mock.calls[1][0]).toEqual([parents[2]]);
  });

  it('should reject every parent of a batch when the batch method throws', async () => {
    const batchFn = vi.fn(() => {
      throw new Error('boom');
    });
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = {};

    await expect(
      Promise.all(parents.map((parent) => resolver(parent, {}, context, {}))),
    ).rejects.toThrow('boom');
    expect(batchFn).toHaveBeenCalledTimes(1);
  });

  it('should reject only the parents an "Error" was returned for', async () => {
    const batchFn = vi.fn((batchedParents: { id: number }[]) =>
      batchedParents.map((parent) =>
        parent.id === 2 ? new Error('nope') : `value-${parent.id}`,
      ),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = {};

    const settled = await Promise.allSettled(
      parents.map((parent) => resolver(parent, {}, context, {})),
    );

    expect(settled.map((entry) => entry.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
    ]);
    expect((settled[1] as PromiseRejectedResult).reason.message).toEqual(
      'nope',
    );
    expect((settled[0] as PromiseFulfilledResult<string>).value).toEqual(
      'value-1',
    );
    expect(batchFn).toHaveBeenCalledTimes(1);
  });

  it('should fall back to a loader of its own when there is no context object', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });

    await Promise.all([
      resolver(parents[0], {}, undefined, {}),
      resolver(parents[1], {}, undefined, {}),
    ]);

    expect(batchFn).toHaveBeenCalledTimes(2);
  });

  it('should fall back to a loader of its own when the arguments cannot be serialized', async () => {
    const batchFn = vi.fn((batchedParents: unknown[]) =>
      batchedParents.map(() => 'value'),
    );
    const resolver = createBatchFieldResolver(batchFn, { name: 'test' });
    const context = {};
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    await Promise.all([
      resolver(parents[0], circular, context, {}),
      resolver(parents[1], circular, context, {}),
    ]);

    expect(batchFn).toHaveBeenCalledTimes(2);
  });
});

describe('createBatchFieldResolver within graphql-js', () => {
  type Post = { id: number; authorId: number };

  // Each batch tags its values with a version, so a value served from the
  // cache of an earlier execution shows up as a stale version.
  const createSchema = () => {
    let version = 0;
    const batchFn = vi.fn((posts: Post[]) => {
      version++;
      return posts.map((post) => `author-${post.authorId}-v${version}`);
    });
    const schema = buildSchema(`
      type Post { id: Int! author: String! }
      type Query { posts: [Post!]! }
      type Subscription { postAdded: Post! }
    `);
    const postType = schema.getType('Post') as any;
    postType.getFields().author.resolve = createBatchFieldResolver(batchFn, {
      name: 'test',
      dataLoader: { cacheKeyFn: (post: Post) => post.authorId },
    });
    return { schema, batchFn };
  };

  beforeAll(async () => {
    await loadDataLoaderPackage();
  });

  it('should not serve one subscription event from the cache of another', async () => {
    const { schema, batchFn } = createSchema();
    async function* events() {
      yield { postAdded: { id: 1, authorId: 7 } };
      yield { postAdded: { id: 2, authorId: 7 } };
    }
    (schema.getSubscriptionType()!.getFields().postAdded as any).subscribe =
      events;

    const stream = (await subscribe({
      schema,
      document: parse('subscription { postAdded { author } }'),
      // A subscription runs every one of its events with this very context.
      contextValue: {},
    })) as AsyncIterable<any>;
    const authors: string[] = [];
    for await (const result of stream) {
      authors.push(result.data.postAdded.author);
    }

    expect(authors).toEqual(['author-7-v1', 'author-7-v2']);
    expect(batchFn).toHaveBeenCalledTimes(2);
  });

  it('should not share loaders between executions that share a context', async () => {
    const { schema, batchFn } = createSchema();
    const rootValue = { posts: [{ id: 1, authorId: 7 }] };
    const contextValue = {};
    const run = () =>
      execute({
        schema,
        document: parse('{ posts { author } }'),
        rootValue,
        contextValue,
      }) as Promise<any>;

    const first = await run();
    const second = await run();

    expect(first.data.posts[0].author).toEqual('author-7-v1');
    expect(second.data.posts[0].author).toEqual('author-7-v2');
    expect(batchFn).toHaveBeenCalledTimes(2);
  });

  it('should still batch the parents of every root field of an execution', async () => {
    const { schema, batchFn } = createSchema();
    const rootValue = {
      posts: [
        { id: 1, authorId: 7 },
        { id: 2, authorId: 8 },
      ],
    };

    const result = (await execute({
      schema,
      document: parse('{ a: posts { author } b: posts { author } }'),
      rootValue,
      contextValue: {},
    })) as any;

    expect(result.data.b[1].author).toEqual('author-8-v1');
    expect(batchFn).toHaveBeenCalledTimes(1);
  });

  it('should give every subscription event loaders of its own, even with shared variables (graphql 17)', async () => {
    // graphql 17 runs every event with the variables of the subscription
    // itself: only the path the event starts from is new.
    const batchFn = vi.fn((posts: unknown[]) => posts.map(() => 'value'));
    const resolver = createBatchFieldResolver(batchFn, {
      name: 'test',
      dataLoader: { cacheKeyFn: () => 'same-key' },
    });
    const context = {};
    const variableValues = {};
    const eventInfo = () => {
      const root = { prev: undefined, key: 'postAdded' };
      return {
        operation: { operation: 'subscription' },
        variableValues,
        path: { prev: root, key: 'author' },
      };
    };

    await resolver({ id: 1 }, {}, context, eventInfo());
    await resolver({ id: 1 }, {}, context, eventInfo());

    expect(batchFn).toHaveBeenCalledTimes(2);
  });
});

describe('getSharedLoader', () => {
  const createUserLoader = () => ({
    batch: vi.fn((ids: number[]) => ids.map((id) => `user-${id}`)),
  });

  beforeAll(async () => {
    await loadDataLoaderPackage();
  });

  it('should share one batch and one cache between the fields of an execution', async () => {
    const userLoader = createUserLoader();
    const context = {};
    const info = { variableValues: {} };

    const postAuthors = getSharedLoader(userLoader, context, info) as any;
    const commentAuthors = getSharedLoader(userLoader, context, info) as any;
    const [first, second] = await Promise.all([
      postAuthors.load(1),
      commentAuthors.load(2),
    ]);
    const cached = await commentAuthors.load(1);

    expect([first, second, cached]).toEqual(['user-1', 'user-2', 'user-1']);
    expect(postAuthors).toBe(commentAuthors);
    expect(userLoader.batch).toHaveBeenCalledTimes(1);
    expect(userLoader.batch).toHaveBeenCalledWith([1, 2], context);
  });

  it('should give every execution and every loader a cache of its own', async () => {
    const userLoader = createUserLoader();
    const otherLoader = createUserLoader();
    const context = {};

    const first = getSharedLoader(userLoader, context, { variableValues: {} });
    const second = getSharedLoader(userLoader, context, { variableValues: {} });
    const other = getSharedLoader(otherLoader, context, { variableValues: {} });

    expect(first).not.toBe(second);
    expect(first).not.toBe(other);
  });
});
