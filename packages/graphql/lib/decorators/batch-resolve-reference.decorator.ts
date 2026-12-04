import { SetMetadata } from '@nestjs/common';
import { BATCH_RESOLVER_METADATA } from '../graphql.constants.js';
import {
  BatchFieldMetadata,
  BatchResolveFieldOptions,
} from './batch-resolve-field.decorator.js';
import { ResolveReference } from './resolve-reference.decorator.js';

/**
 * Reference resolver (method) decorator that is handed **every entity
 * representation of a type requested by the router at once**, instead of
 * being called once per representation, the same way `@BatchResolveField()`
 * is for fields.
 *
 * The method must return either a `Map` keyed by the representations (or by
 * `keyBy(representation)`), or an array holding one entry per representation,
 * in the very same order. Representations missing from the `Map` resolve to
 * `null`.
 *
 * @example
 * ```ts
 * @BatchResolveReference({ keyBy: (reference) => reference.id })
 * async resolveReferences(@Parent() references: { id: string }[]) {
 *   const users = await this.usersService.findByIds(references.map((r) => r.id));
 *   return new Map(users.map((user) => [user.id, user]));
 * }
 * ```
 *
 * @publicApi
 */
export function BatchResolveReference<TReference = any, TKey = any>(
  options?: Pick<
    BatchResolveFieldOptions<TReference, TKey>,
    'keyBy' | 'dataLoader'
  >,
): MethodDecorator {
  return (target, key, descriptor) => {
    ResolveReference()(target, key, descriptor);
    SetMetadata(BATCH_RESOLVER_METADATA, {
      keyBy: options?.keyBy,
      dataLoader: options?.dataLoader,
    } satisfies BatchFieldMetadata)(target, key, descriptor);
  };
}
