import { Test } from '@nestjs/testing';
import { GraphQLObjectType, GraphQLSchema } from 'graphql';
import {
  Args,
  Context,
  Field,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  ID,
  InputType,
  Int,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';
import { createArgsMapper } from '../../../lib/utils/map-args-to-props.util.js';

/**
 * At run time, an overriding handler keeps the `@Args()` (and their pipes) of every parameter it
 * does not decorate again (see `getParamArgsMetadata()`), so the schema has to declare them too.
 * A parameter the override no longer declares is not one of its arguments any more.
 */

@InputType()
class OrdersFilterInput {
  @Field({ name: 'placed_after', nullable: true })
  placedAfter?: string;
}

@ObjectType()
class Customer {
  @Field(() => ID)
  id: string;
}

@Resolver({ isAbstract: true })
abstract class CustomerScopedResolver {
  @Query(() => String)
  orders(
    @Args('customerId', { type: () => ID }) _customerId: string,
    @Args('limit', { type: () => Int, defaultValue: 20 }) _limit: number,
  ) {
    return '';
  }

  @Query(() => String)
  invoices(
    @Args('customerId', { type: () => ID }) _customerId: string,
    @Args('limit', { type: () => Int, defaultValue: 20 }) _limit: number,
  ) {
    return '';
  }

  @Query(() => String)
  refunds(
    @Args('customerId', { type: () => ID }) _customerId: string,
    @Args('filter') _filter: OrdersFilterInput,
  ) {
    return '';
  }

  @Query(() => String)
  payments(
    @Args('customerId', { type: () => ID }) _customerId: string,
    @Args('filter') _filter: OrdersFilterInput,
  ) {
    return '';
  }

  @Query(() => String)
  drop(
    @Args('id', { type: () => ID }) _id: string,
    @Args('extra', { type: () => String }) _extra: string,
  ) {
    return '';
  }

  @Query(() => String)
  shift(
    @Args('id', { type: () => ID }) _id: string,
    @Args('limit', { type: () => Int }) _limit = 20,
  ) {
    return '';
  }

  @Query(() => String)
  receipts(
    @Args('customerId', { type: () => ID }) _customerId: string,
    @Args('limit', { type: () => Int, defaultValue: 20 }) _limit: number,
  ) {
    return '';
  }
}

@Resolver(() => Customer)
class ShopResolver extends CustomerScopedResolver {
  // Decorates only the last parameter again
  @Query(() => String)
  override orders(
    _customerId: string,
    @Args('limit', { type: () => Int, defaultValue: 10 }) _limit: number,
  ) {
    return '';
  }

  // Decorates no parameter again
  @Query(() => String)
  override invoices(_customerId: string, _limit: number) {
    return '';
  }

  // Decorates the first parameter again, the input type is inherited
  @Query(() => String)
  override refunds(
    @Args('id', { type: () => ID }) _customerId: string,
    _filter: object,
  ) {
    return '';
  }

  // Binds the last parameter to something else
  @Query(() => String)
  override payments(
    @Args('id', { type: () => ID }) _customerId: string,
    @Context() _context: object,
  ) {
    return '';
  }

  // Drops the last parameter
  @Query(() => String)
  override drop(@Args('id', { type: () => ID }) _id: string) {
    return '';
  }

  // Declares the parameter of another index again
  @Query(() => String)
  override shift(@Args('limit', { type: () => Int }) _limit = 10) {
    return '';
  }

  // Decorates no parameter again, and no parameter types are emitted for it
  @Query(() => String)
  override receipts(_customerId: string, _limit: number) {
    return '';
  }

  @Query(() => Customer)
  customer() {
    return { id: '1' };
  }

  @ResolveField(() => String)
  note(@Parent() _customer: Customer, @Args('lang') _lang: string) {
    return '';
  }
}

@Resolver(() => Customer)
class LocalizedShopResolver extends ShopResolver {
  @ResolveField(() => String)
  override note(_customer: Customer, _lang: string) {
    return '';
  }
}

Reflect.deleteMetadata('design:paramtypes', ShopResolver.prototype, 'receipts');

describe('TypeMetadataStorage - @Args() an override inherits', () => {
  let schema: GraphQLSchema;

  const argsOf = (fieldName: string, typeName = 'Query') =>
    (schema.getType(typeName) as GraphQLObjectType)
      .getFields()
      [fieldName].args.map(
        ({ name, type, defaultValue }) =>
          `${name}: ${type}${
            defaultValue === undefined ? '' : ` = ${defaultValue}`
          }`,
      );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schema = await moduleRef
      .get(GraphQLSchemaFactory)
      .create([LocalizedShopResolver]);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  it('should declare the arguments an override does not decorate again', () => {
    expect(argsOf('orders')).toEqual(['customerId: ID!', 'limit: Int! = 10']);
    expect(argsOf('refunds')).toEqual([
      'id: ID!',
      'filter: OrdersFilterInput!',
    ]);
  });

  it('should declare the arguments of an override that decorates no parameter', () => {
    expect(argsOf('invoices')).toEqual(['customerId: ID!', 'limit: Int! = 20']);
  });

  it('should inherit the arguments when no parameter types are emitted', () => {
    expect(argsOf('receipts')).toEqual(['customerId: ID!', 'limit: Int! = 20']);
  });

  it('should not declare an inherited argument whose parameter is bound to something else', () => {
    expect(argsOf('payments')).toEqual(['id: ID!']);
  });

  it('should not declare an inherited argument whose parameter the override drops', () => {
    expect(argsOf('drop')).toEqual(['id: ID!']);
    expect(argsOf('shift')).toEqual(['limit: Int!']);
  });

  it('should declare the arguments an overriding field resolver inherits', () => {
    expect(argsOf('note', 'Customer')).toEqual(['lang: String!']);
  });

  it('should map the renamed fields of an inherited argument', () => {
    const mapArgs = createArgsMapper(LocalizedShopResolver, 'refunds');
    expect(mapArgs({ id: '7', filter: { placed_after: '2020' } })).toEqual({
      id: '7',
      filter: { placedAfter: '2020' },
    });
  });

  it('should not map an inherited argument whose parameter is bound to something else', () => {
    const mapArgs = createArgsMapper(LocalizedShopResolver, 'payments');
    const args = { id: '7', filter: { placed_after: '2020' } };
    expect(mapArgs(args)).toEqual(args);
  });
});
