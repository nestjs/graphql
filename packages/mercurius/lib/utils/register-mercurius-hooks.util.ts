import { FastifyInstance } from 'fastify';
import { MercuriusHooksObject } from '../interfaces/mercurius-hook.interface.js';
import { isArray, isNull, isUndefined } from './validation.util.js';

// Standard GraphQL hooks are registered on app.graphql even in gateway mode;
// only gateway-specific hooks belong on app.graphqlGateway.
const GATEWAY_HOOKS = new Set<string>([
  'preGatewayExecution',
  'preGatewaySubscriptionExecution',
  'onGatewayReplaceSchema',
]);

export function registerMercuriusHooks(
  app: FastifyInstance,
  hooks?: MercuriusHooksObject | null,
  key: 'graphql' | 'graphqlGateway' = 'graphql',
): void {
  if (isUndefined(hooks) || isNull(hooks)) {
    return;
  }

  Object.entries(hooks).forEach(([hookName, hookFn]: [any, any]) => {
    if (isUndefined(hookFn) || isNull(hookFn)) {
      return;
    }

    const targetKey =
      key === 'graphqlGateway' && !GATEWAY_HOOKS.has(hookName)
        ? 'graphql'
        : key;

    if (isArray<any>(hookFn)) {
      hookFn.forEach((fn) => (app[targetKey] as any).addHook(hookName, fn));
      return;
    }

    (app[targetKey] as any).addHook(hookName, hookFn);
  });
}
