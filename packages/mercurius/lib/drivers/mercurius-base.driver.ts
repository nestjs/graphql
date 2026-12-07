import { isFunction } from '@nestjs/common/utils/shared.utils.js';
import { AbstractGraphQLDriver, GqlModuleOptions } from '@nestjs/graphql';
import { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { NoSchemaIntrospectionCustomRule, validate } from 'graphql';
import { IncomingMessage, Server, ServerResponse } from 'http';
import { createAsyncIterator } from '../utils/async-iterator.util.js';

/**
 * The behaviour shared by the Mercurius drivers: per-request context objects
 * and subscription filters.
 */
export abstract class MercuriusBaseDriver<
  T extends Record<string, any> = GqlModuleOptions,
> extends AbstractGraphQLDriver<T> {
  get instance(): FastifyInstance<
    Server,
    IncomingMessage,
    ServerResponse,
    FastifyBaseLogger
  > {
    return this.httpAdapterHost?.httpAdapter?.getInstance?.();
  }

  public async stop(): Promise<void> {}

  public async mergeDefaultOptions(options: T): Promise<T> {
    options = await super.mergeDefaultOptions(options);
    // Before Mercurius registers its routes, under its own "prefix" option
    this.rejectEmptyPathParams(this.instance, options.prefix, options.path);
    this.wrapContextResolver(options);
    this.applyIntrospectionOption(options);
    return options;
  }

  /**
   * Registered by the drivers once Mercurius is: it hands the subscriptions
   * received over WebSocket to graphql-js without validating them, so the
   * rule "applyIntrospectionOption" adds never sees them.
   */
  protected refuseSubscriptionIntrospection(app: FastifyInstance, options: T) {
    if (this.isIntrospectionEnabled(options)) {
      return;
    }
    app.graphql.addHook(
      'preSubscriptionExecution',
      async (schema, document) => {
        const [error] = validate(schema, document, [
          NoSchemaIntrospectionCustomRule,
        ]);
        if (error) {
          throw error;
        }
      },
    );
  }

  /**
   * Mercurius has no "introspection" option: introspection is refused
   * through a validation rule, added to the "validationRules" when the option
   * is `false`.
   */
  private applyIntrospectionOption(options: Record<string, any>) {
    if (this.isIntrospectionEnabled(options)) {
      return;
    }
    const { validationRules } = options;
    options.validationRules = isFunction(validationRules)
      ? (...args: unknown[]) => [
          ...(validationRules(...args) || []),
          NoSchemaIntrospectionCustomRule,
        ]
      : [...(validationRules || []), NoSchemaIntrospectionCustomRule];
  }

  /**
   * Unlike Apollo Server, Mercurius serves introspection in production too,
   * so only an explicit `false` disables it.
   */
  private isIntrospectionEnabled(options: Record<string, any>): boolean {
    return options.introspection !== false;
  }

  public subscriptionWithFilter(
    instanceRef: unknown,
    filterFn: (
      payload: any,
      variables: any,
      context: any,
    ) => boolean | Promise<boolean>,
    createSubscribeContext: Function,
  ) {
    // Not "mercurius.withFilter()": the async generator it returns cannot be
    // closed while it waits for an event that passes the filter, so the
    // source of a subscription the client has left would stay open
    const subscribe = createSubscribeContext();
    return async (root: any, variables: any, context: any, info: any) => {
      const source = await subscribe(root, variables, context, info);
      if (!isFunction(source?.[Symbol.asyncIterator])) {
        // Not an event stream: graphql-js refuses it, as it does for a
        // subscription without a filter
        return source;
      }
      return createAsyncIterator(
        source,
        (payload: any) =>
          filterFn.call(instanceRef, payload, variables, context),
        (err) => context.app.log.error(err),
      );
    };
  }

  private wrapContextResolver(
    targetOptions: GqlModuleOptions,
    originalOptions: GqlModuleOptions = { ...targetOptions },
  ) {
    if (!targetOptions.context) {
      targetOptions.context = (req: unknown) => ({ req });
    } else if (isFunction(targetOptions.context)) {
      targetOptions.context = async (...args: unknown[]) => {
        const ctx = await (originalOptions.context as Function)(...args);
        const request = args[0] as Record<string, unknown>;
        return this.assignReqProperty(ctx, request);
      };
    } else {
      targetOptions.context = (req: Record<string, unknown>) => {
        // The object is shared by all requests, so each one gets its own copy
        // (made by "assignReqProperty"; Mercurius then assigns per-request
        // state, e.g. `reply`, onto it)
        return this.assignReqProperty(originalOptions.context, req);
      };
    }
  }

  private assignReqProperty(
    ctx: Record<string, unknown> | undefined,
    req: unknown,
  ) {
    if (!ctx) {
      return { req };
    }
    if (typeof ctx !== 'object') {
      return ctx;
    }
    // Never hand out `ctx` itself: when the same object is returned for every
    // request, all of them would see the `req` of the first one, and the
    // per-request state Mercurius and Nest assign onto it (`reply`, the
    // context id).
    return ctx.req && typeof ctx.req === 'object'
      ? this.cloneContext(ctx)
      : this.cloneContext(ctx, { req });
  }

  private cloneContext(
    ctx: Record<string, unknown>,
    properties?: Record<string, unknown>,
  ) {
    // Keeps the prototype, and so the methods of class-based contexts
    return Object.assign(
      Object.create(Object.getPrototypeOf(ctx)),
      ctx,
      properties,
    );
  }
}
