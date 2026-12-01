import { Test } from '@nestjs/testing';
import {
  Args,
  ArgsType,
  Field,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  ID,
  InputType,
  Int,
  Query,
  Resolver,
  TypeMetadataStorage,
} from '../../lib/index.js';
import { createArgsMapper } from '../../lib/utils/map-args-to-props.util.js';

@InputType()
class PostsFilterInput {
  @Field(() => String, { name: 'author', nullable: true })
  authorId?: string;
}

@InputType()
class DeletePostsInput extends PostsFilterInput {
  @Field(() => ID)
  authorId: string;
}

@InputType()
class AddressInput {
  @Field({ name: 'zip_code' })
  zipCode: string;
}

@InputType()
class IntlAddressInput extends AddressInput {
  @Field({ name: 'country_code', nullable: true })
  countryCode?: string;
}

@InputType()
class ShipmentInput {
  @Field(() => AddressInput)
  address: AddressInput;
}

@InputType()
class IntlShipmentInput extends ShipmentInput {
  @Field(() => IntlAddressInput)
  declare address: IntlAddressInput;
}

@ArgsType()
class TargetUserArgs {
  @Field(() => Int, { name: 'id' })
  userId: number;
}

@ArgsType()
class AuditArgs {
  // the property name is the schema name of "TargetUserArgs#userId"
  @Field(() => String, { name: 'request_id', nullable: true })
  id?: string;
}

@InputType()
class RangeInput {
  @Field(() => String, { name: 'since', nullable: true })
  from?: string;

  @Field(() => Int, { name: 'limit', nullable: true })
  since?: number;
}

@ArgsType()
class SearchArgs {
  @Field(() => RangeInput)
  range: RangeInput;
}

@InputType()
class CursorInput {
  // the schema name of one property is the property name of another
  @Field(() => ID, { name: 'id', nullable: true })
  lastEventId?: string;

  @Field(() => ID, { name: 'accountId', nullable: true })
  id?: string;
}

@ArgsType()
class TransfersArgs {
  @Field(() => ID, { name: 'id', nullable: true })
  lastEventId?: string;

  @Field(() => ID, { name: 'accountId', nullable: true })
  id?: string;

  @Field(() => CursorInput, { nullable: true })
  cursor?: CursorInput;
}

@ArgsType()
class LastEventArgs {
  @Field(() => ID, { name: 'id', nullable: true })
  lastEventId?: string;
}

@ArgsType()
class AccountArgs {
  @Field(() => ID, { name: 'accountId', nullable: true })
  id?: string;
}

@Resolver()
class PostsResolver {
  @Query(() => String)
  suspendUser(
    @Args() target: TargetUserArgs,
    @Args() audit: AuditArgs,
  ): string {
    return 'ok';
  }

  @Query(() => String)
  suspendUserParamsSwapped(
    @Args() audit: AuditArgs,
    @Args() target: TargetUserArgs,
  ): string {
    return 'ok';
  }

  @Query(() => String)
  search(@Args('range') range: RangeInput, @Args() search: SearchArgs): string {
    return 'ok';
  }

  @Query(() => String)
  transfers(@Args() args: TransfersArgs): string {
    return 'ok';
  }

  @Query(() => String)
  accountTransfers(
    @Args() lastEvent: LastEventArgs,
    @Args() account: AccountArgs,
  ): string {
    return 'ok';
  }

  @Query(() => String)
  accountTransfersParamsSwapped(
    @Args() account: AccountArgs,
    @Args() lastEvent: LastEventArgs,
  ): string {
    return 'ok';
  }

  @Query(() => String)
  deletePosts(@Args('input') input: DeletePostsInput): string {
    return 'ok';
  }

  @Query(() => String)
  ship(@Args('input') input: IntlShipmentInput): string {
    return 'ok';
  }
}

describe('createArgsMapper', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    await moduleRef.get(GraphQLSchemaFactory).create([PostsResolver]);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  it('should not map an inherited rename over a re-declared property', () => {
    const mapArgs = createArgsMapper(PostsResolver, 'deletePosts');
    expect(mapArgs({ input: { authorId: '42', author: null } })).toEqual({
      input: { authorId: '42', author: null },
    });
  });

  it('should map a re-declared nested input type with its own renames', () => {
    const mapArgs = createArgsMapper(PostsResolver, 'ship');
    expect(
      mapArgs({
        input: { address: { zip_code: '10115', country_code: 'DE' } },
      }),
    ).toEqual({
      input: { address: { zipCode: '10115', countryCode: 'DE' } },
    });
  });

  it.each(['suspendUser', 'suspendUserParamsSwapped'])(
    'should map every @ArgsType() class from the incoming arguments (%s)',
    (methodName) => {
      const mapArgs = createArgsMapper(PostsResolver, methodName);
      expect(mapArgs({ id: 7, request_id: 'everyone' })).toEqual({
        userId: 7,
        id: 'everyone',
      });
      expect(mapArgs({ id: 7, request_id: null })).toEqual({
        userId: 7,
        id: null,
      });
      expect(mapArgs({ id: 7 })).toEqual({ userId: 7 });
    },
  );

  it('should map an argument declared by several parameters only once', () => {
    const mapArgs = createArgsMapper(PostsResolver, 'search');
    expect(mapArgs({ range: { since: '2020', limit: 5 } })).toEqual({
      range: { from: '2020', since: 5 },
    });
  });

  describe('when the schema names are kept', () => {
    it('should keep the schema names next to the property names', () => {
      const mapArgs = createArgsMapper(PostsResolver, 'ship', {
        keepSchemaNames: true,
      });
      expect(mapArgs({ input: { address: { zip_code: '10115' } } })).toEqual({
        input: { address: { zip_code: '10115', zipCode: '10115' } },
      });
    });

    it('should not keep a schema name that is the property name of another field', () => {
      const mapArgs = createArgsMapper(PostsResolver, 'transfers', {
        keepSchemaNames: true,
      });
      // "id" is the property of the "accountId" field, it must not hold the
      // value of the "id" field
      expect(mapArgs({ id: 'e1' })).toEqual({ lastEventId: 'e1' });
      expect(mapArgs({ id: 'e1', accountId: 'alice' })).toEqual({
        lastEventId: 'e1',
        accountId: 'alice',
        id: 'alice',
      });
      expect(mapArgs({ cursor: { id: 'e2' } })).toEqual({
        cursor: { lastEventId: 'e2' },
      });
      expect(mapArgs({ cursor: [{ id: 'e2' }] })).toEqual({
        cursor: [{ lastEventId: 'e2' }],
      });
    });

    it.each([
      ['accountTransfers', { id: 'e1' }, { lastEventId: 'e1' }],
      ['accountTransfersParamsSwapped', { id: 'e1' }, { lastEventId: 'e1' }],
      ['suspendUser', { id: 7 }, { userId: 7 }],
      ['suspendUserParamsSwapped', { id: 7 }, { userId: 7 }],
    ])(
      'should not keep a schema name that is a property name of another @ArgsType() class (%s)',
      (methodName, args, expected) => {
        const mapArgs = createArgsMapper(PostsResolver, methodName, {
          keepSchemaNames: true,
        });
        expect(mapArgs(args)).toEqual(expected);
      },
    );
  });
});
