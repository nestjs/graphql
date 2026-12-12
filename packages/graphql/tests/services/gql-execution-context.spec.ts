import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { GraphQLObjectType } from 'graphql';
import { GqlExecutionContext } from '../../lib/services/gql-execution-context.js';

class TestResolver {
  testHandler() {}
}

const createExecutionContext = (args: any[], type = 'graphql') => {
  const host = new ExecutionContextHost(
    args,
    TestResolver,
    TestResolver.prototype.testHandler,
  );
  host.setType(type);
  return host;
};

describe('GqlExecutionContext', () => {
  it('should expose the positions of a field resolver call', () => {
    const context = GqlExecutionContext.create(
      createExecutionContext(['root', { id: 1 }, 'ctx', 'info']),
    );

    expect(context.getType()).toBe('graphql');
    expect(context.getClass()).toBe(TestResolver);
    expect(context.getHandler()).toBe(TestResolver.prototype.testHandler);
    expect(context.getRoot()).toBe('root');
    expect(context.getArgs()).toEqual({ id: 1 });
    expect(context.getContext()).toBe('ctx');
    expect(context.getInfo()).toBe('info');
  });

  it('should align the positions of a reference resolver call (no "args")', () => {
    const context = GqlExecutionContext.create(
      createExecutionContext([{ __typename: 'User', id: 1 }, 'ctx', 'info']),
    );

    expect(context.getRoot()).toEqual({ __typename: 'User', id: 1 });
    expect(context.getArgs()).toBeUndefined();
    expect(context.getContext()).toBe('ctx');
    expect(context.getInfo()).toBe('info');
  });

  it('should align the positions of a "resolveType" call (no "args")', () => {
    const abstractType = new GraphQLObjectType({ name: 'Node', fields: {} });
    const context = GqlExecutionContext.create(
      createExecutionContext([{ id: 1 }, 'ctx', 'info', abstractType]),
    );

    expect(context.getArgs()).toBeUndefined();
    expect(context.getContext()).toBe('ctx');
    expect(context.getInfo()).toBe('info');
  });

  it('should leave the arguments of non-graphql contexts untouched', () => {
    const args = ['req', 'res', 'next'];
    const context = GqlExecutionContext.create(
      createExecutionContext(args, 'http'),
    );

    expect(context.getType()).toBe('http');
    expect(context.switchToHttp().getRequest()).toBe('req');
    expect(context.switchToHttp().getResponse()).toBe('res');
    expect(context.switchToHttp().getNext()).toBe('next');
    expect(context.getArgByIndex(1)).toBe('res');
  });
});
