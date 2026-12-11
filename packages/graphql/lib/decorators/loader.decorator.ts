import {
  ArgumentMetadata,
  ExecutionContext,
  Injectable,
  PipeTransform,
  Type,
  createParamDecorator,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { BatchLoader } from '../interfaces/batch-loader.interface.js';
import {
  getSharedLoader,
  preloadDataLoaderPackage,
} from '../utils/batch-field-resolver.util.js';
import { normalizeResolverArgs } from '../utils/normalize-resolver-args.js';

const ExecutionScope = createParamDecorator(
  (_data: unknown, host: ExecutionContext) => {
    const [, , context, info] = normalizeResolverArgs(host.getArgs());
    return { context, info };
  },
);

/**
 * Hands the `@Loader()` parameter the `DataLoader` the requested `BatchLoader`
 * provider runs with in the current execution. A pipe, so that Nest resolves
 * it with dependency injection in the module of the resolver.
 */
@Injectable()
class BatchLoaderPipe implements PipeTransform {
  constructor(private readonly moduleRef: ModuleRef) {}

  transform(
    { context, info }: { context: unknown; info: unknown },
    { data }: ArgumentMetadata,
  ) {
    // A custom decorator hands its own data over: here, the loader class.
    const batchLoader = this.moduleRef.get<BatchLoader>(
      data as unknown as Type<BatchLoader>,
      { strict: false },
    );
    return getSharedLoader(batchLoader, context, info);
  }
}

/**
 * Resolver parameter decorator that injects the `DataLoader` of a
 * `BatchLoader` provider. Every field that injects the same provider shares
 * one batch and one cache per execution (a request, or a single event of a
 * subscription).
 *
 * @example
 * ```ts
 * @ResolveField(() => User)
 * author(@Parent() post: Post, @Loader(UserLoader) users: DataLoader<number, User>) {
 *   return users.load(post.authorId);
 * }
 * ```
 *
 * @publicApi
 */
export function Loader(loader: Type<BatchLoader>): ParameterDecorator {
  preloadDataLoaderPackage();
  return ExecutionScope(loader, BatchLoaderPipe);
}
