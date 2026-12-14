import { FastifyInstance } from 'fastify';
import { vi } from 'vitest';
import { registerMercuriusHooks } from '../../lib/utils/register-mercurius-hooks.util.js';

function createMockApp() {
  return {
    graphql: {
      addHook: vi.fn(),
    },
    graphqlGateway: {
      addHook: vi.fn(),
    },
  } as unknown as FastifyInstance & {
    graphql: { addHook: ReturnType<typeof vi.fn> };
    graphqlGateway: { addHook: ReturnType<typeof vi.fn> };
  };
}

describe('registerMercuriusHooks', () => {
  it('should register standard hooks on app.graphql by default', () => {
    const app = createMockApp();
    const preParsing = vi.fn();
    const preExecution1 = vi.fn();
    const preExecution2 = vi.fn();

    registerMercuriusHooks(app, {
      preParsing,
      preExecution: [preExecution1, preExecution2],
    });

    expect(app.graphql.addHook).toHaveBeenCalledTimes(3);
    expect(app.graphql.addHook).toHaveBeenCalledWith('preParsing', preParsing);
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preExecution',
      preExecution1,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preExecution',
      preExecution2,
    );
    expect(app.graphqlGateway.addHook).not.toHaveBeenCalled();
  });

  it('should route standard MercuriusHooksObject hooks to app.graphql when key is graphqlGateway', () => {
    const app = createMockApp();
    const preParsing = vi.fn();
    const preValidation = vi.fn();
    const preExecution1 = vi.fn();
    const preExecution2 = vi.fn();
    const onResolution = vi.fn();
    const preSubscriptionParsing = vi.fn();
    const preSubscriptionExecution = vi.fn();
    const onSubscriptionResolution = vi.fn();
    const onSubscriptionEnd = vi.fn();

    registerMercuriusHooks(
      app,
      {
        preParsing,
        preValidation,
        preExecution: [preExecution1, preExecution2],
        onResolution,
        preSubscriptionParsing,
        preSubscriptionExecution,
        onSubscriptionResolution,
        onSubscriptionEnd,
      },
      'graphqlGateway',
    );

    expect(app.graphqlGateway.addHook).not.toHaveBeenCalled();
    expect(app.graphql.addHook).toHaveBeenCalledTimes(9);
    expect(app.graphql.addHook).toHaveBeenCalledWith('preParsing', preParsing);
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preValidation',
      preValidation,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preExecution',
      preExecution1,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preExecution',
      preExecution2,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'onResolution',
      onResolution,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preSubscriptionParsing',
      preSubscriptionParsing,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preSubscriptionExecution',
      preSubscriptionExecution,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'onSubscriptionResolution',
      onSubscriptionResolution,
    );
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'onSubscriptionEnd',
      onSubscriptionEnd,
    );
  });

  it('should route gateway-specific hooks to app.graphqlGateway when key is graphqlGateway', () => {
    const app = createMockApp();
    const preGatewayExecution = vi.fn();
    const preGatewaySubscriptionExecution = vi.fn();
    const onGatewayReplaceSchema = vi.fn();
    const preExecution = vi.fn();

    registerMercuriusHooks(
      app,
      {
        preGatewayExecution,
        preGatewaySubscriptionExecution,
        onGatewayReplaceSchema,
        preExecution,
      } as any,
      'graphqlGateway',
    );

    expect(app.graphqlGateway.addHook).toHaveBeenCalledTimes(3);
    expect(app.graphqlGateway.addHook).toHaveBeenCalledWith(
      'preGatewayExecution',
      preGatewayExecution,
    );
    expect(app.graphqlGateway.addHook).toHaveBeenCalledWith(
      'preGatewaySubscriptionExecution',
      preGatewaySubscriptionExecution,
    );
    expect(app.graphqlGateway.addHook).toHaveBeenCalledWith(
      'onGatewayReplaceSchema',
      onGatewayReplaceSchema,
    );
    expect(app.graphql.addHook).toHaveBeenCalledTimes(1);
    expect(app.graphql.addHook).toHaveBeenCalledWith(
      'preExecution',
      preExecution,
    );
  });

  it('should ignore null or undefined hooks and hook entries without throwing', () => {
    const app = createMockApp();

    registerMercuriusHooks(app, undefined, 'graphqlGateway');
    registerMercuriusHooks(app, null, 'graphqlGateway');
    registerMercuriusHooks(
      app,
      {
        preParsing: undefined,
        preExecution: null as any,
      },
      'graphqlGateway',
    );

    expect(app.graphql.addHook).not.toHaveBeenCalled();
    expect(app.graphqlGateway.addHook).not.toHaveBeenCalled();
  });
});
