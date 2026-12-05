import { Logger } from '@nestjs/common';
import { BatchLoaderOptions } from '../interfaces/batch-loader-options.interface.js';
import { BatchLoader } from '../interfaces/batch-loader.interface.js';
import { normalizeResolverArgs } from './normalize-resolver-args.js';

/**
 * Structural type of a `DataLoader` instance. Declared locally so that the
 * optional `dataloader` peer dependency never leaks into the public type
 * definitions of this package.
 */
interface DataLoaderLike {
  load(key: any): Promise<any>;
}

interface BatchKey {
  parent: any;
  info: any;
}

type BatchLoaderConstructor = new (
  batchFn: (keys: readonly any[]) => Promise<ArrayLike<any>>,
  options?: BatchLoaderOptions,
) => DataLoaderLike;

const MISSING_DATALOADER_PACKAGE_MESSAGE =
  'The "dataloader" package is missing. Install it to use the @BatchResolveField() decorator ("$ npm i dataloader").';

const logger = new Logger('BatchResolveField');

let dataLoaderRef: BatchLoaderConstructor | undefined;
let dataLoaderPromise: Promise<BatchLoaderConstructor> | undefined;
let hasLoggedMissingPackage = false;

/**
 * Resolves the optional `dataloader` peer dependency, memoizing both the
 * pending import and the resolved constructor.
 */
export function loadDataLoaderPackage(): Promise<BatchLoaderConstructor> {
  dataLoaderPromise ??= import('dataloader').then(
    (loadedModule) => {
      dataLoaderRef = ((loadedModule as any).default ??
        loadedModule) as BatchLoaderConstructor;
      return dataLoaderRef;
    },
    () => {
      throw new Error(MISSING_DATALOADER_PACKAGE_MESSAGE);
    },
  );
  return dataLoaderPromise;
}

/**
 * Starts resolving `dataloader` while the schema is still being built, so that
 * batch field resolvers can instantiate their loaders synchronously once
 * queries start coming in. A failure here is reported when the field is
 * actually resolved, where it can be surfaced as a GraphQL error.
 */
export function preloadDataLoaderPackage(): void {
  loadDataLoaderPackage().catch((err) => {
    // The very same error is thrown again when the field is resolved, so it
    // still reaches the client - it is logged here to surface it at boot time.
    if (!hasLoggedMissingPackage) {
      hasLoggedMissingPackage = true;
      logger.error(err.message);
    }
  });
}

/**
 * Turns the value returned by a batch method into the positional array
 * `dataloader` expects: one entry per parent, in the very same order.
 */
export function mapBatchResultToParents(
  result: unknown,
  parents: readonly any[],
  keyBy: ((parent: any) => any) | undefined,
  name: string,
): any[] {
  if (result instanceof Map) {
    return keyBy
      ? parents.map((parent) => result.get(keyBy(parent)))
      : parents.map((parent) => result.get(parent));
  }
  if (Array.isArray(result)) {
    if (result.length !== parents.length) {
      throw new Error(
        `"${name}" returned ${result.length} value(s) for ${parents.length} parent(s). A batch field resolver that returns an array must return exactly one entry per parent, in the very same order.`,
      );
    }
    return result;
  }
  throw new Error(
    `"${name}" must return either a "Map" keyed by the parent objects (or by "keyBy(parent)" when that option is set), or an array holding one entry per parent. Received "${
      result === null ? 'null' : typeof result
    }".`,
  );
}

/**
 * Options describing how a single `@BatchResolveField()` method is turned into
 * a regular GraphQL field resolver.
 */
export interface BatchFieldResolverOptions {
  /**
   * Identifier used in error and warning messages, e.g. `PostResolver#author`.
   */
  name: string;
  /**
   * Derives the key a parent is looked up with in the returned `Map`.
   */
  keyBy?: (parent: any) => any;
  /**
   * Options forwarded to the underlying `DataLoader`.
   */
  dataLoader?: BatchLoaderOptions;
}

/**
 * Wraps a batch method - one that receives every parent of the current
 * execution layer at once - into a field resolver that GraphQL can call once
 * per parent. The parents are accumulated by a `DataLoader` created lazily per
 * execution (see `getScopeKeys()`) and per field arguments.
 */
export function createBatchFieldResolver(
  batchFn: (...args: any[]) => any,
  options: BatchFieldResolverOptions,
) {
  const { name, keyBy, dataLoader: dataLoaderOptions } = options;
  const rootScope: LoaderScope = new Map();
  let hasWarnedAboutContext = false;

  const userCacheKeyFn = dataLoaderOptions?.cacheKeyFn;
  const loaderOptions: BatchLoaderOptions = {
    ...dataLoaderOptions,
    // Keys carry the info of their own call; caching still goes by the parent.
    cacheKeyFn: (key: BatchKey) =>
      userCacheKeyFn ? userCacheKeyFn(key.parent) : key.parent,
  };

  const createLoader = (
    DataLoaderRef: BatchLoaderConstructor,
    args: any,
    context: any,
  ): DataLoaderLike =>
    new DataLoaderRef(async (keys: readonly BatchKey[]) => {
      const parents = keys.map((key) => key.parent);
      // Each batch gets the info of its own first parent, not that of the call
      // that happened to create the loader (another alias or depth).
      return mapBatchResultToParents(
        await batchFn(parents, args, context, keys[0].info),
        parents,
        keyBy,
        name,
      );
    }, loaderOptions);

  const resolveLoader = (
    DataLoaderRef: BatchLoaderConstructor,
    args: any,
    context: any,
    info: any,
  ): DataLoaderLike => {
    if (!context || typeof context !== 'object') {
      if (!hasWarnedAboutContext) {
        hasWarnedAboutContext = true;
        logger.warn(
          `"${name}" cannot batch its calls because the GraphQL execution context is not an object. Every parent will be resolved in a batch of its own.`,
        );
      }
      return createLoader(DataLoaderRef, args, context);
    }
    const argsKey = createArgsKey(args);
    if (argsKey === null) {
      // The arguments cannot be serialized, so there is no way to tell whether
      // two parents were requested with the same ones. Play it safe and give
      // this call a loader of its own.
      return createLoader(DataLoaderRef, args, context);
    }
    const scope = getLoaderScope(rootScope, getScopeKeys(context, info));
    let loader = scope.get(argsKey);
    if (!loader) {
      loader = createLoader(DataLoaderRef, args, context);
      scope.set(argsKey, loader);
    }
    return loader;
  };

  return function batchFieldResolver(...resolverArgs: any[]) {
    // Reference resolvers are called without the arguments object.
    const [parent, args, context, info] = normalizeResolverArgs(resolverArgs);
    if (dataLoaderRef) {
      return resolveLoader(dataLoaderRef, args, context, info).load({
        parent,
        info,
      });
    }
    return loadDataLoaderPackage().then((DataLoaderRef) =>
      resolveLoader(DataLoaderRef, args, context, info).load({ parent, info }),
    );
  };
}

/**
 * The loaders of one scope: by field arguments, or by `BatchLoader` provider.
 */
type LoaderScope = Map<unknown, DataLoaderLike>;

const CHILD_SCOPES = Symbol('batch loader scopes');
// For the keys that do not take a property (e.g., a frozen context).
const childScopesOfSealedKeys = new WeakMap<
  object,
  Map<LoaderScope, LoaderScope>
>();

/**
 * Walks down from `scope` through the scopes of `keys`, creating the missing
 * ones. Each key holds its child scopes itself, on a hidden property (as Nest
 * pins the context id on the GraphQL context), so that they are freed along
 * with it: V8 frees the entries of a long-lived `WeakMap` only in full
 * collections, which would promote every execution's loaders to the old space.
 */
function getLoaderScope(scope: LoaderScope, keys: object[]): LoaderScope {
  for (const key of keys) {
    let children: Map<LoaderScope, LoaderScope> | undefined =
      key[CHILD_SCOPES] ?? childScopesOfSealedKeys.get(key);
    if (!children) {
      children = new Map();
      if (!Reflect.defineProperty(key, CHILD_SCOPES, { value: children })) {
        childScopesOfSealedKeys.set(key, children);
      }
    }
    let next = children.get(scope);
    if (!next) {
      next = new Map();
      children.set(scope, next);
    }
    scope = next;
  }
  return scope;
}

const sharedLoaders: LoaderScope = new Map();

/**
 * Returns the `DataLoader` a `BatchLoader` provider runs with in the current
 * execution, shared by every field that asks for it with `@Loader()`, so that
 * a key loaded by one field is served from the cache to the others.
 */
export function getSharedLoader(
  batchLoader: BatchLoader,
  context: any,
  info: any,
): DataLoaderLike | Promise<DataLoaderLike> {
  const resolve = (DataLoaderRef: BatchLoaderConstructor) => {
    const createLoader = () =>
      new DataLoaderRef(
        async (keys: readonly any[]) =>
          mapBatchResultToParents(
            await batchLoader.batch(keys as any[], context),
            keys,
            undefined,
            batchLoader.constructor.name,
          ),
        batchLoader.dataLoader,
      );
    if (!context || typeof context !== 'object') {
      return createLoader();
    }
    const scope = getLoaderScope(sharedLoaders, getScopeKeys(context, info));
    let loader = scope.get(batchLoader);
    if (!loader) {
      loader = createLoader();
      scope.set(batchLoader, loader);
    }
    return loader;
  };
  return dataLoaderRef
    ? resolve(dataLoaderRef)
    : loadDataLoaderPackage().then(resolve);
}

/**
 * The objects the loaders of a field hang off, each one narrowing the scope
 * of the one before it, so that the loaders (and their cache) never outlive
 * any of them: the request (the context), the execution (graphql-js coerces
 * the variables into a new object for each one, while one context may serve
 * several, e.g. every event of a subscription) and the subscription event
 * (graphql 17 reuses the variables between events, but not the root path).
 */
function getScopeKeys(context: object, info: any): object[] {
  const keys: unknown[] = [context, info?.variableValues];
  if (info?.operation?.operation === 'subscription') {
    let path = info.path;
    while (path?.prev) {
      path = path.prev;
    }
    keys.push(path);
  }
  return keys.filter((key): key is object => !!key && typeof key === 'object');
}

/**
 * Parents queried with different field arguments must not end up in the same
 * batch, as the batch method is handed a single arguments object. `graphql-js`
 * builds the arguments object in schema order, which makes the serialized form
 * stable across the field invocations of a given query.
 */
function createArgsKey(args: any): string | null {
  if (!args || typeof args !== 'object' || Object.keys(args).length === 0) {
    return '';
  }
  try {
    return JSON.stringify(args);
  } catch {
    return null;
  }
}
