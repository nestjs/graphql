import { Test } from '@nestjs/testing';
import {
  buildSchema,
  ConstValueNode,
  graphql,
  GraphQLArgument,
  GraphQLInputField,
  GraphQLSchema,
  parseConstValue,
  valueFromAST,
} from 'graphql';
import {
  Args,
  Field,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  InputType,
  Int,
  Query,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';
import {
  cloneDefaultValue,
  isolateDefaultValues,
} from '../../../lib/schema-builder/helpers/clone-default-value.helper.js';
import { completeDefaultValues } from '../../../lib/schema-builder/helpers/complete-default-values.helper.js';

@InputType()
class ChannelOptions {
  @Field(() => [String])
  moderators: string[] = [];

  @Field()
  since: Date = new Date(0);
}

@InputType()
class CreateChannelInput {
  @Field()
  name: string;

  @Field(() => [String])
  members: string[] = [];

  @Field(() => ChannelOptions)
  options: ChannelOptions = new ChannelOptions();
}

@InputType()
class PostFilter {
  @Field({ defaultValue: 'published' })
  status: string;

  @Field(() => Int, { defaultValue: 2 })
  limit: number;
}

@InputType()
class AccessList {
  @Field(() => [String])
  users: string[] = [];
}

@InputType()
class SharingInput {
  @Field(() => AccessList)
  readers: AccessList;

  @Field(() => AccessList)
  editors: AccessList;
}

@InputType()
class CreateDocumentInput {
  @Field()
  title: string;

  @Field(() => SharingInput)
  sharing: SharingInput = { readers: {}, editors: {} } as SharingInput;
}

@Resolver()
class DefaultValuesResolver {
  @Query(() => String)
  createChannel(
    @Args('input') input: CreateChannelInput,
    @Args('tags', { type: () => [String], defaultValue: [] }) tags: string[],
  ): string {
    return 'ok';
  }

  @Query(() => String)
  channelOptions(@Args('input') input: CreateChannelInput): string {
    return 'ok';
  }

  @Query(() => String)
  share(
    @Args('sharing', {
      type: () => SharingInput,
      defaultValue: { readers: {}, editors: {} },
    })
    sharing: SharingInput,
  ): string {
    return 'ok';
  }

  @Query(() => String)
  shareAll(
    @Args('lists', { type: () => [AccessList], defaultValue: [{}, {}] })
    lists: AccessList[],
  ): string {
    return 'ok';
  }

  @Query(() => String)
  createDocument(@Args('input') input: CreateDocumentInput): string {
    return 'ok';
  }

  @Query(() => String)
  posts(
    @Args('filter', { type: () => PostFilter, defaultValue: {} })
    filter: PostFilter,
  ): string {
    return 'ok';
  }
}

describe('Default value helpers', () => {
  let schemaFactory: GraphQLSchemaFactory;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schemaFactory = moduleRef.get(GraphQLSchemaFactory);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  const execute = async (schema: GraphQLSchema, source: string) => {
    const rootValue = {
      createChannel: ({ input, tags }) => {
        input.members.push('creator');
        tags.push('new');
        return JSON.stringify({ members: input.members, tags });
      },
      channelOptions: ({ input: { options } }) => {
        options.moderators.push('creator');
        options.since.setTime(options.since.getTime() + 1);
        return JSON.stringify(options);
      },
      posts: ({ filter }) => JSON.stringify(filter),
      share: ({ sharing }) => {
        sharing.readers.users.push('reader');
        sharing.editors.users.push('editor');
        return JSON.stringify(sharing);
      },
      shareAll: ({ lists }) => {
        lists.forEach((list, index) => list.users.push(`user${index}`));
        return JSON.stringify(lists);
      },
      createDocument: ({ input: { sharing } }) => {
        sharing.readers.users.push('reader');
        sharing.editors.users.push('editor');
        return JSON.stringify(sharing);
      },
    };
    const { data, errors } = await graphql({ schema, source, rootValue });
    expect(errors).toBeUndefined();
    return data;
  };

  describe('cloneDefaultValue', () => {
    it('should copy plain arrays and objects, schema class instances and dates only', () => {
      class Money {
        constructor(public amount: number) {}
      }
      const money = new Money(5);
      const options = new ChannelOptions();
      const value = {
        tags: ['a'],
        nested: { money, options },
        date: new Date(0),
      };
      const copy = cloneDefaultValue(value);

      expect(copy).toEqual(value);
      expect(copy).not.toBe(value);
      expect(copy.tags).not.toBe(value.tags);
      expect(copy.nested).not.toBe(value.nested);
      expect(copy.nested.money).toBe(money);
      expect(copy.nested.options).not.toBe(options);
      expect(copy.nested.options).toBeInstanceOf(ChannelOptions);
      expect(copy.nested.options.moderators).not.toBe(options.moderators);
      expect(copy.nested.options.since).not.toBe(options.since);
      expect(copy.date).not.toBe(value.date);
    });
  });

  describe('isolateDefaultValues', () => {
    it('should give every operation its own copy of an array default', async () => {
      const schema = isolateDefaultValues(
        await schemaFactory.create([DefaultValuesResolver]),
      );
      const query = '{ createChannel(input: { name: "lobby" }) }';

      expect(await execute(schema, query)).toEqual({
        createChannel: JSON.stringify({ members: ['creator'], tags: ['new'] }),
      });
      expect(await execute(schema, query)).toEqual({
        createChannel: JSON.stringify({ members: ['creator'], tags: ['new'] }),
      });
    });

    it('should give every operation its own copy of an input type instance default', async () => {
      const schema = isolateDefaultValues(
        await schemaFactory.create([DefaultValuesResolver]),
      );
      const query = '{ channelOptions(input: { name: "lobby" }) }';
      const expected = {
        channelOptions: JSON.stringify({
          moderators: ['creator'],
          since: new Date(1),
        }),
      };

      expect(await execute(schema, query)).toEqual(expected);
      expect(await execute(schema, query)).toEqual(expected);
    });

    describe('with the graphql 17 default memo', () => {
      type Graphql17Element = (GraphQLArgument | GraphQLInputField) & {
        default?: { literal: ConstValueNode };
        _memoizedCoercedDefaultValue?: unknown;
      };

      // The tests run on graphql 16. These are the steps that graphql 17 takes
      // to read the default of an argument or input field (`coerceDefaultValue()`
      // in `src/utilities/coerceInputValue.ts`): it keeps the first value in
      // `_memoizedCoercedDefaultValue` and returns that one to every later operation.
      const readDefaultLikeGraphql17 = (element: Graphql17Element) => {
        if (element._memoizedCoercedDefaultValue !== undefined) {
          return element._memoizedCoercedDefaultValue;
        }
        const value = element.default
          ? valueFromAST(element.default.literal, element.type)
          : element.defaultValue;
        element._memoizedCoercedDefaultValue = value;
        return value;
      };

      // What a resolver does when it changes the default it gets in place
      const pushIntoDefault = (element: Graphql17Element, item: string) => {
        const value = readDefaultLikeGraphql17(element);
        if (Array.isArray(value)) {
          value.push(item);
        }
      };

      it('should give every operation its own copy of a default value', async () => {
        const schema = isolateDefaultValues(
          await schemaFactory.create([DefaultValuesResolver]),
        );
        const tags = schema
          .getQueryType()!
          .getFields()
          .createChannel.args.find((arg) => arg.name === 'tags')!;

        pushIntoDefault(tags, 'new');

        expect(readDefaultLikeGraphql17(tags)).toEqual([]);
      });

      it('should give every operation its own copy of an sdl default', () => {
        // graphql 17 keeps an sdl default as a literal in `default`, not in `defaultValue`
        const schema = buildSchema(
          'type Query { list(xs: [String] = ["a"]): [String] }',
        );
        const xs: Graphql17Element = schema.getQueryType()!.getFields().list
          .args[0];
        xs.defaultValue = undefined;
        xs.default = { literal: parseConstValue('["a"]') };
        isolateDefaultValues(schema);

        pushIntoDefault(xs, 'z');

        expect(readDefaultLikeGraphql17(xs)).toEqual(['a']);
      });
    });
  });

  describe('completeDefaultValues', () => {
    it('should complete an argument default with the input field defaults', async () => {
      const schema = completeDefaultValues(
        await schemaFactory.create([DefaultValuesResolver]),
      );
      const expected = {
        posts: JSON.stringify({ status: 'published', limit: 2 }),
      };

      expect(await execute(schema, '{ posts }')).toEqual(expected);
      expect(await execute(schema, '{ posts(filter: {}) }')).toEqual(expected);
    });

    it('should give every nested input its own copy of a field default', async () => {
      const schema = isolateDefaultValues(
        await schemaFactory.create([DefaultValuesResolver]),
      );
      const sharing = JSON.stringify({
        readers: { users: ['reader'] },
        editors: { users: ['editor'] },
      });

      expect(await execute(schema, '{ share }')).toEqual({ share: sharing });
      expect(
        await execute(
          schema,
          '{ share(sharing: { readers: {}, editors: {} }) }',
        ),
      ).toEqual({ share: sharing });
      expect(await execute(schema, '{ shareAll }')).toEqual({
        shareAll: JSON.stringify([{ users: ['user0'] }, { users: ['user1'] }]),
      });
      expect(
        await execute(schema, '{ createDocument(input: { title: "notes" }) }'),
      ).toEqual({ createDocument: sharing });
    });
  });
});
