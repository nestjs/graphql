import { Test } from '@nestjs/testing';
import { GraphQLObjectType, GraphQLSchema, validateSchema } from 'graphql';
import {
  Args,
  Directive,
  Extensions,
  Field,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  ID,
  InterfaceType,
  ObjectType,
  Query,
  ResolveField,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';

/**
 * The field resolver binder runs the `@ResolveField()` handler of the most specific supertype on
 * a type that has none of its own, whichever declaration of the field the type ends up serving
 * (its own, or the one of another interface it lists later). That field has to carry the
 * handler's arguments, and the extensions, directives and complexity the declaration leaves
 * unset. What the type declares itself (type, nullability, description, extensions) wins.
 */

@InterfaceType()
abstract class Payee {
  @Field(() => ID)
  id: string;

  @Field()
  salary: string;

  @Field({ nullable: true })
  bonus?: string;
}

@InterfaceType()
abstract class StaffMember {
  @Field()
  salary: string;
}

@InterfaceType()
abstract class Rewarded {
  @Field()
  bonus: string;
}

@ObjectType({ implements: () => [StaffMember, Payee] })
class Manager implements StaffMember, Payee {
  id: string;
  salary: string;
  bonus: string;
}

@ObjectType({ implements: () => [Payee, StaffMember, Rewarded] })
class Employee implements Payee, StaffMember, Rewarded {
  id: string;
  salary: string;
  bonus: string;
}

@ObjectType({ implements: () => [Payee, StaffMember] })
class Director implements Payee, StaffMember {
  id: string;

  @Extensions({ role: 'superadmin' })
  @Field({ description: 'Paid by the board' })
  salary: string;

  bonus: string;
}

@Resolver(() => Payee)
class PayeeResolver {
  @Extensions({ role: 'admin', audit: true })
  @Directive('@payroll')
  @ResolveField('salary', () => String, {
    description: 'Paid monthly',
    complexity: 5,
  })
  getSalary(): string {
    return '';
  }

  @Extensions({ role: 'admin' })
  @ResolveField('bonus', () => String, { nullable: true })
  getBonus(): string {
    return '';
  }
}

@ObjectType()
class Account {
  @Field(() => ID)
  id: string;

  @Field(() => [String])
  invoices: string[];
}

@ObjectType()
class BusinessAccount extends Account {
  @Field(() => [String], { description: 'Invoices, with VAT' })
  declare invoices: string[];
}

@Resolver(() => Account)
class AccountsResolver {
  @Query(() => [Account])
  accounts(): Account[] {
    return [];
  }

  @Extensions({ role: 'admin' })
  @ResolveField()
  invoices(@Args('tenant', { type: () => String }) _tenant: string): string[] {
    return [];
  }
}

@Resolver()
class PeopleResolver {
  @Query(() => [Payee])
  payees(): Payee[] {
    return [];
  }

  @Query(() => [Manager])
  managers(): Manager[] {
    return [];
  }

  @Query(() => [Employee])
  employees(): Employee[] {
    return [];
  }

  @Query(() => [Director])
  directors(): Director[] {
    return [];
  }

  @Query(() => [BusinessAccount])
  businessAccounts(): BusinessAccount[] {
    return [];
  }
}

describe('TypeMetadataStorage - metadata of a field resolver bound on a subtype', () => {
  let schema: GraphQLSchema;

  const getField = (typeName: string, fieldName: string) =>
    (schema.getType(typeName) as GraphQLObjectType).getFields()[fieldName];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schema = await moduleRef
      .get(GraphQLSchemaFactory)
      .create([PeopleResolver, PayeeResolver, AccountsResolver], {
        skipCheck: true,
      });
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  it('should generate a valid schema', () => {
    expect(validateSchema(schema).map(({ message }) => message)).toEqual([]);
  });

  it.each(['Manager', 'Employee'])(
    'should serve the extensions of the handler on an implementer that takes the field from any interface (%s)',
    (typeName) => {
      expect(getField(typeName, 'salary').extensions).toMatchObject({
        role: 'admin',
        audit: true,
        complexity: 5,
      });
      expect(
        getField(typeName, 'salary').astNode.directives.map(
          ({ name }) => name.value,
        ),
      ).toEqual(['payroll']);
    },
  );

  it('should serve the arguments and extensions of the handler on a subclass that declares the field again', () => {
    const invoices = getField('BusinessAccount', 'invoices');

    expect(invoices.extensions).toMatchObject({ role: 'admin' });
    expect(invoices.args.map(({ name, type }) => `${name}: ${type}`)).toEqual([
      'tenant: String!',
    ]);
  });

  it("should keep the type's own nullability and description", () => {
    expect(String(getField('Employee', 'salary').type)).toBe('String!');
    expect(getField('Employee', 'salary').description).toBeUndefined();
    expect(String(getField('Director', 'salary').type)).toBe('String!');
    expect(getField('Director', 'salary').description).toBe(
      'Paid by the board',
    );
    expect(getField('BusinessAccount', 'invoices').description).toBe(
      'Invoices, with VAT',
    );
  });

  it("should keep the type's own extensions over the handler's", () => {
    expect(getField('Director', 'salary').extensions).toMatchObject({
      role: 'superadmin',
      audit: true,
    });
  });

  it('should keep a non-null field another interface requires', () => {
    expect(String(getField('Employee', 'bonus').type)).toBe('String!');
    expect(getField('Employee', 'bonus').extensions).toMatchObject({
      role: 'admin',
    });
  });

  it('should leave the host type as it was', () => {
    expect(String(getField('Payee', 'bonus').type)).toBe('String');
    expect(getField('Payee', 'salary').description).toBe('Paid monthly');
    expect(getField('Payee', 'salary').extensions).toMatchObject({
      role: 'admin',
    });
  });
});
