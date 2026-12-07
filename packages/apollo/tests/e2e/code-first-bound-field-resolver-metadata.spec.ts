import { ApolloServer } from '@apollo/server';
import { ForbiddenException, INestApplication, Module } from '@nestjs/common';
import {
  Args,
  Extensions,
  Field,
  FieldMiddleware,
  GraphQLModule,
  InterfaceType,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';

/**
 * A field middleware that reads the role a field requires from the extensions of the field the
 * request selects. A `@ResolveField()` handler of a supertype runs on every subtype that has none
 * of its own, so its role has to be served on those subtypes too.
 */
const checkRole: FieldMiddleware = async ({ info }, next) => {
  const { role } = info.parentType.getFields()[info.fieldName].extensions;
  if (role) {
    throw new ForbiddenException(`${role} only`);
  }
  return next();
};

@InterfaceType()
abstract class Payee {
  @Field()
  salary: string;
}

@InterfaceType()
abstract class StaffMember {
  @Field()
  salary: string;
}

@ObjectType({ implements: () => [StaffMember, Payee] })
class Manager implements Payee {
  salary: string;
}

@ObjectType({ implements: () => [Payee, StaffMember] })
class Employee implements Payee {
  salary: string;
}

@ObjectType({ implements: () => [Payee] })
class Director implements Payee {
  @Extensions({ role: 'superadmin' })
  @Field()
  salary: string;
}

@ObjectType()
class Account {
  @Field(() => [String])
  invoices: string[];
}

@ObjectType()
class BusinessAccount extends Account {
  @Field(() => [String], { description: 'Invoices, with VAT' })
  declare invoices: string[];
}

@Resolver(() => Payee)
class PayeeResolver {
  @Extensions({ role: 'admin' })
  @ResolveField('salary')
  getSalary(@Parent() payee: Payee): string {
    return `${payee.salary} EUR`;
  }
}

@Resolver(() => Account)
class AccountsResolver {
  @Extensions({ role: 'admin' })
  @ResolveField(() => [String])
  invoices(
    @Args('tenant', { type: () => String, nullable: true }) tenant?: string,
  ): string[] {
    return [`invoice of ${tenant}`];
  }
}

@Resolver()
class StaffResolver {
  @Query(() => Manager)
  manager() {
    return { salary: '120000' };
  }

  @Query(() => Employee)
  employee() {
    return { salary: '90000' };
  }

  @Query(() => Director)
  director() {
    return { salary: '150000' };
  }

  @Query(() => Account)
  account() {
    return { invoices: [] };
  }

  @Query(() => BusinessAccount)
  businessAccount() {
    return { invoices: [] };
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      buildSchemaOptions: { fieldMiddleware: [checkRole] },
    }),
  ],
  providers: [StaffResolver, PayeeResolver, AccountsResolver],
})
class StaffModule {}

describe('Code-first field resolver metadata on subtypes', () => {
  let app: INestApplication;
  let apolloClient: ApolloServer;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [StaffModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    apolloClient =
      app.get<GraphQLModule<ApolloDriver>>(GraphQLModule).graphQlAdapter
        ?.instance;
  });

  afterAll(async () => {
    await app.close();
  });

  const errorsOf = async (query: string) => {
    const response = await apolloClient.executeOperation({ query });
    const { singleResult } = response.body as any;
    return (singleResult.errors ?? []).map(({ message }) => message);
  };

  it.each(['manager', 'employee'])(
    'should refuse the handler of an interface on an implementer, whichever interface it lists last (%s)',
    async (field) => {
      expect(await errorsOf(`{ ${field} { salary } }`)).toEqual(['admin only']);
    },
  );

  it('should keep the stricter role an implementer declares itself', async () => {
    expect(await errorsOf('{ director { salary } }')).toEqual([
      'superadmin only',
    ]);
  });

  it('should refuse the handler of a parent class on a subclass that declares the field again', async () => {
    expect(
      await errorsOf('{ businessAccount { invoices(tenant: "acme") } }'),
    ).toEqual(['admin only']);
  });
});
