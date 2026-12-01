import { Test } from '@nestjs/testing';
import { graphql, GraphQLSchema } from 'graphql';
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
