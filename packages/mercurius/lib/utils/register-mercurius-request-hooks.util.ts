import { ResolverDecoratorHost } from '@nestjs/graphql';
import { FastifyInstance } from 'fastify';
import { GraphQLError } from 'graphql';

const REQUEST_HOOK_STATE = Symbol('nestjs:mercurius:requestHookState');

/**
 * Wires the "request start"/"request end" hooks registered through the
 * `ResolverDecoratorHost` into the Mercurius request lifecycle so that
 * consumers can instrument (and measure) a single GraphQL operation.
 *
 * Note: Mercurius triggers `onResolution` only for the operations it has
 * executed, and has no hook for the ones it refuses (a document that cannot
 * be parsed or validated, variables that cannot be coerced, a failing
 * `preExecution` hook, etc.). `app.graphql()` is therefore wrapped, so that
 * the "request end" hook also runs for the operations it rejects.
 */
export function registerMercuriusRequestHooks(
  app: FastifyInstance,
  resolverDecoratorHost?: ResolverDecoratorHost,
): void {
  if (!resolverDecoratorHost) {
    return;
  }

  // Even in the gateway setup, the request lifecycle hooks are registered
  // on the underlying Mercurius instance ("graphql"), as the gateway
  // decorator ("graphqlGateway") only supports gateway-specific hooks.
  const graphql = (app as any).graphql;

  const endRequest = (context: any, errors?: readonly GraphQLError[]) => {
    const pending = context?.[REQUEST_HOOK_STATE];
    if (!pending) {
      return;
    }
    context[REQUEST_HOOK_STATE] = undefined;

    return resolverDecoratorHost.onRequestEnd({
      ...pending.hookContext,
      errors,
      state: pending.state,
    });
  };

  graphql.addHook(
    'preParsing',
    async (_schema: any, source: any, context: any) => {
      if (!resolverDecoratorHost.hasRequestHooks() || !context) {
        return;
      }

      const hookContext = {
        query: source,
        ...extractRequestPayload(context),
        context,
      };
      // A failing start hook fails the operation instead of being ignored
      const state = await resolverDecoratorHost.onRequestStart(hookContext);
      context[REQUEST_HOOK_STATE] = { hookContext, state };
    },
  );

  graphql.addHook('onResolution', async (execution: any, context: any) => {
    endRequest(context, execution?.errors);
  });

  // Mercurius (its routes, the WebSocket transport) looks "app.graphql" up
  // on every call. A proxy keeps everything else it exposes ("schema",
  // "addHook()", "replaceSchema()", etc.) pointing at the original.
  (app as any).graphql = new Proxy(graphql, {
    async apply(target, thisArg, [source, context, ...args]) {
      // Same default as Mercurius, which assigns its per-operation state
      // onto this object (so the hooks above receive it as well)
      context = context || {};
      try {
        return await target.call(thisArg, source, context, ...args);
      } catch (err) {
        try {
          // A no-op when "onResolution" already ended the operation
          endRequest(context, toGraphQLErrors(err));
        } catch (hookError) {
          // The refusal is what the client gets, not the hook failure
          context.app?.log?.error?.(hookError);
        }
        throw err;
      }
    },
  });
}

function toGraphQLErrors(error: any): GraphQLError[] {
  // Mercurius errors (e.g. "MER_ERR_GQL_VALIDATION") carry the GraphQL errors
  const errors: unknown[] = Array.isArray(error?.errors)
    ? error.errors
    : [error];
  return errors.map((err: any) =>
    err instanceof GraphQLError
      ? err
      : new GraphQLError(err?.message ?? String(err), {
          originalError: err instanceof Error ? err : undefined,
          extensions: err?.extensions,
        }),
  );
}

/**
 * Mercurius does not pass the operation name and the variables to its
 * "preParsing" hook, so they are read from where its routes take them: the
 * query string of a GET request (variables are JSON-encoded there), the body
 * of any other one - which holds one item per operation when batched.
 */
function extractRequestPayload(context: any): {
  operationName?: string;
  variables?: Record<string, unknown>;
} {
  const request = context.reply?.request;
  if (!request) {
    return {};
  }
  const isGetRequest = request.method === 'GET' || request.method === 'HEAD';
  let payload = isGetRequest ? request.query : request.body;
  if (!isGetRequest && Array.isArray(payload)) {
    // Batched queries: the position of the operation is set on its context
    payload = payload[context.operationId];
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {};
  }
  return {
    operationName: payload.operationName,
    variables: isGetRequest
      ? parseJsonVariables(payload.variables)
      : payload.variables,
  };
}

function parseJsonVariables(
  variables: unknown,
): Record<string, unknown> | undefined {
  if (typeof variables !== 'string' || !variables) {
    return undefined;
  }
  try {
    // Mercurius ("secure-json-parse") ignores a leading byte order mark
    return JSON.parse(
      variables.charCodeAt(0) === 0xfeff ? variables.slice(1) : variables,
    );
  } catch {
    // Mercurius refuses such a request before any hook is called
    return undefined;
  }
}
