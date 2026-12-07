import { ApolloServer } from '@apollo/server';
import { ApolloServerPluginInlineTraceDisabled } from '@apollo/server/plugin/disabled';
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Injectable,
  Module,
  UseGuards,
} from '@nestjs/common';
import {
  Directive,
  Field,
  GqlExecutionContext,
  GraphQLModule,
  ID,
  InterfaceType,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  ResolveReference,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import assert from 'assert';
import {
  ApolloFederationDriver,
  ApolloFederationDriverConfig,
} from '../../lib/index.js';

const records = [
  { id: '1', phone: '555-0101', tier: undefined },
  { id: '2', phone: '555-0102', tier: 'gold' },
];

@Injectable()
class RouterGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return !!GqlExecutionContext.create(context).getContext().router;
  }
}

@ObjectType()
@Directive('@key(fields: "id")')
class Customer {
  @Field(() => ID)
  id: string;
}

// Inherits "@key" and the field resolvers of "Customer"
@ObjectType()
class VipCustomer extends Customer {
  @Field({ nullable: true })
  tier?: string;
}

@ObjectType()
class Partner extends Customer {}

@InterfaceType()
@Directive('@key(fields: "id")')
abstract class Account {
  @Field(() => ID)
  id: string;
}

@ObjectType({ implements: () => [Account] })
@Directive('@key(fields: "id")')
class SavingsAccount implements Account {
  id: string;
}

@Resolver(() => Customer)
class CustomersResolver {
  @Query(() => [Customer])
  customers() {
    return records;
  }

  @Query(() => [VipCustomer])
  vipCustomers() {
    return records.filter((record) => record.tier);
  }

  @ResolveReference()
  @UseGuards(RouterGuard)
  resolveReference(reference: { id: string }) {
    return records.find((record) => record.id === reference.id);
  }

  @ResolveField(() => String)
  phone(@Parent() customer: Customer) {
    return records.find((record) => record.id === customer.id)?.phone;
  }
}

@Resolver(() => Partner)
class PartnersResolver {
  @Query(() => [Partner])
  partners() {
    return records;
  }

  @ResolveReference()
  resolveReference(reference: { id: string }) {
    return { id: `partner:${reference.id}` };
  }
}

@Resolver(() => Account)
class AccountsResolver {
  @Query(() => [SavingsAccount])
  accounts() {
    return records;
  }

  @ResolveReference()
  @UseGuards(RouterGuard)
  resolveReference(reference: { id: string }) {
    return records.find((record) => record.id === reference.id);
  }

  @ResolveField(() => String)
  holderPhone(@Parent() account: Account) {
    return records.find((record) => record.id === account.id)?.phone;
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloFederationDriverConfig>({
      driver: ApolloFederationDriver,
      autoSchemaFile: { federation: 2 },
      fieldResolverEnhancers: ['guards'],
      includeStacktraceInErrorResponses: false,
      plugins: [ApolloServerPluginInlineTraceDisabled()],
    }),
  ],
  providers: [
    CustomersResolver,
    PartnersResolver,
    AccountsResolver,
    RouterGuard,
  ],
})
class ReferenceResolverInheritanceModule {}

describe('Federation - code-first reference resolvers and inheritance', () => {
  let app: INestApplication;
  let apolloClient: ApolloServer;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ReferenceResolverInheritanceModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    const graphqlModule =
      app.get<GraphQLModule<ApolloFederationDriver>>(GraphQLModule);
    apolloClient = graphqlModule.graphQlAdapter?.instance;
  });

  afterAll(async () => {
    await app.close();
  });

  async function resolveEntity(
    representation: { __typename: string } & Record<string, unknown>,
    selection: string,
    contextValue: { router?: boolean } = {},
  ) {
    const response = await apolloClient.executeOperation(
      {
        query: `query ($representations: [_Any!]!) {
          _entities(representations: $representations) {
            ... on ${representation.__typename} { ${selection} }
          }
        }`,
        variables: { representations: [representation] },
      },
      { contextValue },
    );
    assert(response.body.kind === 'single');
    const { data, errors } = response.body.singleResult;
    return {
      entity: (data?._entities as unknown[])?.[0],
      errors: errors?.map((error) => error.message),
    };
  }

  it.each([
    ['the type itself', 'Customer', 'phone'],
    ['a subclass', 'VipCustomer', 'phone'],
    ['a type that implements the interface', 'SavingsAccount', 'holderPhone'],
  ])(
    'should apply the guards of the reference resolver to a reference to %s',
    async (_, __typename, selection) => {
      expect(await resolveEntity({ __typename, id: '1' }, selection)).toEqual({
        entity: null,
        errors: ['Forbidden resource'],
      });
    },
  );

  it('should resolve a reference to a subclass with the reference resolver of the parent type', async () => {
    expect(
      await resolveEntity(
        { __typename: 'VipCustomer', id: '1', tier: 'platinum' },
        'id phone tier',
        { router: true },
      ),
    ).toEqual({
      entity: { id: '1', phone: '555-0101', tier: null },
      errors: undefined,
    });
  });

  it('should resolve a reference to a type with the reference resolver of the interface it implements', async () => {
    expect(
      await resolveEntity(
        { __typename: 'SavingsAccount', id: '2' },
        'id holderPhone',
        { router: true },
      ),
    ).toEqual({
      entity: { id: '2', holderPhone: '555-0102' },
      errors: undefined,
    });
  });

  it('should keep the reference resolver that a subclass declares', async () => {
    expect(
      await resolveEntity({ __typename: 'Partner', id: '1' }, 'id'),
    ).toEqual({ entity: { id: 'partner:1' }, errors: undefined });
  });
});
