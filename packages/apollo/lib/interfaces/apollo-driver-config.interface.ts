import {
  ApolloServerOptionsWithTypeDefs,
  ApolloServerPlugin,
} from '@apollo/server';
import {
  GqlModuleAsyncOptions,
  GqlModuleOptions,
  GqlOptionsFactory,
  SubscriptionConfig,
} from '@nestjs/graphql';
import { GraphiQLOptions } from '../graphiql/interfaces/graphiql-options.interface.js';

type RequestContextHook =
  | 'requestDidStart'
  | 'unexpectedErrorProcessingRequest';

/**
 * An Apollo Server plugin, typed by either build of `@apollo/server`.
 *
 * In a CommonJS application, TypeScript reads the CommonJS typings of
 * `@apollo/server`, while this package reads the ES module ones. The request
 * context holds a `HeaderMap`, a class with a private member, so the hooks that
 * receive the context have unrelated types in the two builds. They can
 * therefore be any function. That function type is overloaded because
 * TypeScript then leaves it out when it infers the parameters of an inline hook.
 *
 * @publicApi
 */
export type ApolloDriverPlugin = Omit<
  ApolloServerPlugin<any>,
  RequestContextHook
> & {
  [Hook in RequestContextHook]?:
    | ApolloServerPlugin<any>[Hook]
    | { (...args: any[]): any; <T>(...args: any[]): any };
};

/**
 *  @publicApi
 */
export interface ServerRegistration {
  /**
   * Path to mount GraphQL API
   */
  path?: string;
}

/**
 *  @publicApi
 */
export interface ApolloDriverConfig
  extends Omit<
      ApolloServerOptionsWithTypeDefs<any>,
      'typeDefs' | 'schema' | 'resolvers' | 'gateway' | 'plugins'
    >,
    ServerRegistration,
    GqlModuleOptions {
  /**
   * Apollo Server plugins.
   */
  plugins?: ApolloDriverPlugin[];

  /**
   * If enabled, graphql-ws will be automatically registered.
   * @see subscriptions for what applies to the operations it serves.
   */
  installSubscriptionHandlers?: boolean;

  /**
   * Subscriptions configuration.
   *
   * The graphql-ws server executes every operation it receives (queries and
   * mutations too, not only subscriptions) outside of Apollo Server. Guards,
   * interceptors, pipes and filters run as they do over HTTP, and so do the
   * `introspection` (with its production default), `validationRules` and
   * `formatError` options, but Apollo Server plugins (the `plugins` option
   * and `@Plugin()` providers) and Apollo Server's other request settings
   * (e.g. `maxRecursiveSelections`) do not. Don't rely on a plugin for checks
   * that WebSocket clients must not get around.
   *
   * An error thrown outside of execution (e.g. by `context` or by a
   * graphql-ws hook) closes the socket with the code 4500. Its message is
   * the close reason unless the environment (`nodeEnv`, else `NODE_ENV`) is
   * production; then the reason is "Internal server error".
   */
  subscriptions?: SubscriptionConfig;

  /**
   * Deprecated boolean alias for GraphiQL.
   * Set to `true` to enable GraphiQL, or `false` to disable the landing page.
   */
  playground?: boolean;

  /**
   * GraphiQL options, or a boolean to enable GraphiQL with default options.
   * GraphiQL is enabled by default in non-production when neither landing page option is configured.
   */
  graphiql?: boolean | GraphiQLOptions;

  /**
   * If enabled, will register a global interceptor that automatically maps
   * "HttpException" class instances to corresponding Apollo errors.
   * @default true
   */
  autoTransformHttpErrors?: boolean;

  /**
   * Controls whether the Apollo Server plugin that preserves HTTP status codes
   * for execution errors is injected. When enabled, execution errors (errors that
   * occur during resolver execution) will have their HTTP status reset to 200,
   * ensuring the response maintains a stable {data, errors} shape. When disabled,
   * HTTP status codes from extensions.http.status will be preserved in the response.
   *
   * This flag is independent of autoTransformHttpErrors and provides granular
   * control over HTTP status handling for high-throughput APIs that need to
   * distinguish between execution errors and request-level errors.
   * @default true
   * @see https://github.com/nestjs/graphql/issues/3997
   */
  preserveHttpStatusForExecutionErrors?: boolean;
}

export type ApolloDriverConfigFactory = GqlOptionsFactory<ApolloDriverConfig>;
export type ApolloDriverAsyncConfig = GqlModuleAsyncOptions<ApolloDriverConfig>;
