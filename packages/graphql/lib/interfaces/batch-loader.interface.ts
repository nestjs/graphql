import { BatchLoaderOptions } from './batch-loader-options.interface.js';

/**
 * A provider that loads values by key in batches, injected into resolvers with
 * the `@Loader()` decorator. Every field that injects it shares one batch and
 * one cache per execution (a request, or a single event of a subscription), so
 * a key loaded by one field is never loaded again by another.
 *
 * Like `@BatchResolveField()`, `batch` returns either a `Map` keyed by the keys
 * or an array holding one entry per key, in the very same order. Keys missing
 * from the `Map` resolve to `undefined`.
 *
 * @example
 * ```ts
 * @Injectable()
 * export class UserLoader implements BatchLoader<number, User> {
 *   constructor(private readonly users: UsersService) {}
 *
 *   async batch(ids: number[]) {
 *     const users = await this.users.findByIds(ids);
 *     return new Map(users.map((user) => [user.id, user]));
 *   }
 * }
 * ```
 *
 * @publicApi
 */
export interface BatchLoader<TKey = any, TValue = any, TContext = any> {
  /**
   * Loads the values of every key requested within one tick, at once. The
   * provider is a singleton: read per-request data from `context`.
   */
  batch(
    keys: TKey[],
    context: TContext,
  ): Map<TKey, TValue> | TValue[] | Promise<Map<TKey, TValue> | TValue[]>;
  /**
   * Options forwarded to the underlying `DataLoader`.
   */
  readonly dataLoader?: BatchLoaderOptions<TKey>;
}
