import { Inject } from '@nestjs/common';
import { ApplicationConfig, HttpAdapterHost } from '@nestjs/core';
import { GraphQLSchema } from 'graphql';
import { GraphQLFactory } from '../graphql.factory.js';
import { GqlModuleOptions, GraphQLDriver } from '../interfaces/index.js';
import { ResolverDecoratorHost } from '../services/resolver-decorator-host.js';
import { normalizeRoutePath } from '../utils/index.js';

/**
 * @publicApi
 */
export abstract class AbstractGraphQLDriver<
  TOptions extends Record<string, any> = GqlModuleOptions,
> implements GraphQLDriver<TOptions>
{
  @Inject()
  protected readonly httpAdapterHost: HttpAdapterHost;

  @Inject()
  protected readonly applicationConfig?: ApplicationConfig;

  @Inject()
  protected readonly graphQlFactory: GraphQLFactory;

  @Inject()
  protected readonly resolverDecoratorHost?: ResolverDecoratorHost;

  public abstract start(options: TOptions): Promise<unknown>;
  public abstract stop(): Promise<void>;

  public async mergeDefaultOptions(
    options: TOptions,
    defaults: Record<string, any> = {
      path: '/graphql',
      fieldResolverEnhancers: [],
    },
  ): Promise<TOptions> {
    const clonedOptions = {
      ...defaults,
      ...options,
    };
    (clonedOptions as Record<string, unknown>).path =
      this.getNormalizedPath(clonedOptions);
    return clonedOptions;
  }

  public generateSchema(options: TOptions): Promise<GraphQLSchema> | null {
    return this.graphQlFactory.generateSchema(options);
  }

  /**
   * Wraps the `subscribe` function of a `@Subscription()` handler with its
   * `filter`. This is the only place the filter is applied, and the default
   * implementation does not apply it: a driver that serves subscriptions must
   * override this method.
   */
  public subscriptionWithFilter(
    instanceRef: unknown,
    filterFn: (
      payload: any,
      variables: any,
      context: any,
    ) => boolean | Promise<boolean>,
    createSubscribeContext: Function,
  ) {
    return createSubscribeContext();
  }

  /**
   * For a route registered on the Fastify instance rather than through the
   * adapter. The router matches a route parameter with an empty path segment
   * ("/tenants//graphql"), which the paths of Nest middleware do not, so such
   * a request would be served without the middleware bound to the route. Like
   * the adapter does for its own routes, passes it to the not-found handler.
   * Only the wildcard ("*") may be empty.
   *
   * The URL is joined from `pathSegments` (e.g. a plugin prefix and a path).
   * Does nothing for an instance that has no hooks (another platform).
   */
  protected rejectEmptyPathParams(
    app: unknown,
    ...pathSegments: Array<string | undefined>
  ) {
    const url = `/${pathSegments.filter(Boolean).join('/')}`.replace(
      /\/{2,}/g,
      '/',
    );
    const addHook = (app as { addHook?: unknown } | undefined)?.addHook;
    if (typeof addHook !== 'function' || !url.includes(':')) {
      return;
    }
    // Compared without the ending slash: a route registered for a prefix
    // alone ("/" below the "prefix" of a plugin) has either form
    const routeUrl = normalizeRoutePath(url);
    addHook.call(
      app,
      'onRequest',
      (request: any, reply: any, done: () => void) => {
        if (normalizeRoutePath(request.routeOptions?.url) === routeUrl) {
          for (const [name, value] of Object.entries(request.params ?? {})) {
            if (value === '' && name !== '*') {
              reply.callNotFound();
              return;
            }
          }
        }
        done();
      },
    );
  }

  protected getNormalizedPath(options: TOptions): string {
    return this.applyGlobalPrefix(options.path, options);
  }

  protected applyGlobalPrefix(path: string, options: TOptions): string {
    const prefix = this.applicationConfig?.getGlobalPrefix() ?? '';
    const useGlobalPrefix = prefix && options.useGlobalPrefix;
    const normalizedPath = normalizeRoutePath(path);
    return useGlobalPrefix
      ? normalizeRoutePath(prefix) + normalizedPath
      : normalizedPath;
  }
}
