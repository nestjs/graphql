import {
  createParamDecorator,
  ExecutionContext,
  INestApplication,
  Module,
  ParseIntPipe,
  PipeTransform,
  UsePipes,
} from '@nestjs/common';
import {
  Args,
  Context,
  Field,
  GqlExecutionContext,
  GraphQLModule,
  GraphQLSchemaHost,
  Info,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { execute, GraphQLObjectType, GraphQLSchema, parse } from 'graphql';
import { of } from 'rxjs';
import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';

@ObjectType()
class Item {
  @Field()
  id: string;

  @Field()
  name: string;
}

class SuffixPipe implements PipeTransform {
  transform(value: unknown) {
    return value && typeof value === 'object'
      ? { ...value, name: `${(value as Item).name}#` }
      : value;
  }
}

const UpperName = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  GqlExecutionContext.create(ctx).getRoot<Item>().name.toUpperCase(),
);

@Resolver(() => Item)
class ItemResolver {
  @Query(() => [Item])
  items() {
    return [
      { id: '1', name: 'a' },
      { id: '2', name: 'b' },
    ];
  }

  @ResolveField(() => String)
  parentName(@Parent() item: Item) {
    return item.name;
  }

  @ResolveField(() => String, { nullable: true })
  upper(@Args('value', { nullable: true }) value?: string) {
    return value?.toUpperCase() ?? null;
  }

  @ResolveField(() => String, { nullable: true })
  contextKey(@Context('key') key?: string) {
    return key ?? null;
  }

  @ResolveField(() => String, { nullable: true })
  contextValue(@Context() context: { key?: string }) {
    return context.key ?? null;
  }

  @ResolveField(() => String)
  path(@Info() info: any, @Parent() item: Item) {
    return `${info.fieldName}:${item.id}`;
  }

  @ResolveField(() => String)
  observed(@Parent() item: Item) {
    return of(`${item.name}!`);
  }

  @ResolveField(() => String, { nullable: true })
  failing(@Parent() item: Item): string {
    throw new Error(`failed ${item.id}`);
  }

  @ResolveField(() => Number, { nullable: true })
  parsed(
    @Args({ name: 'value', type: () => String, nullable: true }, ParseIntPipe)
    value: number,
  ) {
    return value;
  }

  @UsePipes(new SuffixPipe())
  @ResolveField(() => String)
  piped(@Parent() item: Item) {
    return item.name;
  }

  @ResolveField(() => String)
  custom(@UpperName() name: string) {
    return name;
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
    }),
  ],
  providers: [ItemResolver],
})
class FieldResolverParamsModule {}

async function createApp(globalPipe?: PipeTransform) {
  const module = await Test.createTestingModule({
    imports: [FieldResolverParamsModule],
  }).compile();
  const app = module.createNestApplication();
  if (globalPipe) {
    app.useGlobalPipes(globalPipe);
  }
  await app.init();
  return app;
}

function run(schema: GraphQLSchema, query: string, contextValue: unknown = {}) {
  return execute({ schema, document: parse(query), contextValue });
}

function resolveField(schema: GraphQLSchema, field: string, parent: Item) {
  const type = schema.getType('Item') as GraphQLObjectType;
  return type.getFields()[field].resolve!(parent, {}, {}, {} as any);
}

describe('code-first field resolvers with params', () => {
  let app: INestApplication;
  let schema: GraphQLSchema;

  beforeAll(async () => {
    app = await createApp();
    schema = app.get(GraphQLSchemaHost).schema;
  });

  afterAll(async () => {
    await app.close();
  });

  it('should pass @Parent(), @Args(), @Context() and @Info() to the resolver', async () => {
    const result = await run(
      schema,
      '{ items { parentName upper(value: "x") contextKey path } }',
      { key: 'k' },
    );
    expect(result).toEqual({
      data: {
        items: [
          { parentName: 'a', upper: 'X', contextKey: 'k', path: 'path:1' },
          { parentName: 'b', upper: 'X', contextKey: 'k', path: 'path:2' },
        ],
      },
    });
  });

  it('should return the value of a resolver without pipes as it is', () => {
    const value = resolveField(schema, 'parentName', { id: '1', name: 'a' });
    expect(value).toBe('a');
  });

  it('should resolve the last value of an observable', async () => {
    const result = await run(schema, '{ items { observed } }');
    expect(result.data).toEqual({
      items: [{ observed: 'a!' }, { observed: 'b!' }],
    });
  });

  it('should wait for a context that is a thenable', async () => {
    const contextValue = {
      key: 'pending',
      then(resolve: (value: unknown) => void) {
        resolve({ key: 'resolved' });
      },
    };
    const result = await run(
      schema,
      '{ items { contextValue } }',
      contextValue,
    );
    expect(result.data).toEqual({
      items: [{ contextValue: 'resolved' }, { contextValue: 'resolved' }],
    });
  });

  it('should report an error thrown by the resolver', async () => {
    const result = await run(schema, '{ items { id failing } }');
    expect(result.data).toEqual({
      items: [
        { id: '1', failing: null },
        { id: '2', failing: null },
      ],
    });
    expect(result.errors?.map((error) => error.message)).toEqual([
      'failed 1',
      'failed 2',
    ]);
  });

  it('should run the pipes passed to a param decorator', async () => {
    const valid = await run(schema, '{ items { parsed(value: "7") } }');
    expect(valid.data).toEqual({ items: [{ parsed: 7 }, { parsed: 7 }] });

    const invalid = await run(schema, '{ items { parsed(value: "x") } }');
    expect(invalid.errors?.[0].message).toBe(
      'Validation failed (numeric string is expected)',
    );
  });

  it('should run the pipes bound to the method', async () => {
    const result = await run(schema, '{ items { piped } }');
    expect(result.data).toEqual({ items: [{ piped: 'a#' }, { piped: 'b#' }] });
  });

  it('should run custom param decorators', async () => {
    const result = await run(schema, '{ items { custom } }');
    expect(result.data).toEqual({ items: [{ custom: 'A' }, { custom: 'B' }] });
  });

  describe('with a global pipe', () => {
    let appWithPipe: INestApplication;
    let schemaWithPipe: GraphQLSchema;

    beforeAll(async () => {
      appWithPipe = await createApp(new SuffixPipe());
      schemaWithPipe = appWithPipe.get(GraphQLSchemaHost).schema;
    });

    afterAll(async () => {
      await appWithPipe.close();
    });

    it('should run the global pipe for the params', async () => {
      const result = await run(schemaWithPipe, '{ items { parentName } }');
      expect(result.data).toEqual({
        items: [{ parentName: 'a#' }, { parentName: 'b#' }],
      });
    });
  });
});
