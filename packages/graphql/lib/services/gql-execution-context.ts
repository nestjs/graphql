import { ContextType, ExecutionContext } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { GraphQLArgumentsHost } from './gql-arguments-host.js';
import { normalizeResolverArgs } from '../utils/normalize-resolver-args.js';

export type GqlContextType = 'graphql' | ContextType;
export type GraphQLExecutionContext = GqlExecutionContext;

export class GqlExecutionContext
  extends ExecutionContextHost
  implements GraphQLArgumentsHost
{
  static create(context: ExecutionContext): GqlExecutionContext {
    const type = context.getType<GqlContextType>();
    const gqlContext = new GqlExecutionContext(
      type === 'graphql'
        ? normalizeResolverArgs(context.getArgs())
        : context.getArgs(),
      context.getClass(),
      context.getHandler(),
    );
    gqlContext.setType(type);
    return gqlContext;
  }

  getType<TContext extends string = GqlContextType>(): TContext {
    return super.getType();
  }

  getRoot<T = any>(): T {
    return this.getArgByIndex(0);
  }

  getArgs<T = any>(): T {
    return this.getArgByIndex(1);
  }

  getContext<T = any>(): T {
    return this.getArgByIndex(2);
  }

  getInfo<T = any>(): T {
    return this.getArgByIndex(3);
  }
}
