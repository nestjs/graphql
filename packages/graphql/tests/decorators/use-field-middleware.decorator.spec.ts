import { Test } from '@nestjs/testing';
import { graphql, GraphQLSchema } from 'graphql';
import {
  Field,
  FieldMiddleware,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  ID,
  InterfaceType,
  ObjectType,
  PickType,
  Query,
  Resolver,
  TypeMetadataStorage,
  UseFieldMiddleware,
} from '../../lib/index.js';
import { getUseFieldMiddleware } from '../../lib/decorators/use-field-middleware.decorator.js';
import { MetadataLoader } from '../../lib/plugin/metadata-loader.js';

const wrap =
  (name: string): FieldMiddleware =>
  async (_ctx, next) =>
    `${name}(${await next()})`;

describe('@UseFieldMiddleware decorator', () => {
  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  it('should collect middleware per member, the lowest decorator first', () => {
    const a = wrap('a');
    const b = wrap('b');
    const c = wrap('c');

    class Target {
      @UseFieldMiddleware(c)
      @UseFieldMiddleware(a, b)
      property: string;

      @UseFieldMiddleware(a)
      method() {}
    }

    expect(getUseFieldMiddleware(Target.prototype, 'property')).toEqual([
      a,
      b,
      c,
    ]);
    expect(getUseFieldMiddleware(Target.prototype, 'method')).toEqual([a]);
    expect(getUseFieldMiddleware(Target.prototype, 'other')).toEqual([]);
  });

  it('should extend inherited middleware without mutating the parent', () => {
    const a = wrap('a');
    const b = wrap('b');

    class Parent {
      @UseFieldMiddleware(a)
      property: string;
    }
    class Child extends Parent {
      @UseFieldMiddleware(b)
      declare property: string;
    }

    expect(getUseFieldMiddleware(Parent.prototype, 'property')).toEqual([a]);
    expect(getUseFieldMiddleware(Child.prototype, 'property')).toEqual([a, b]);
  });

  it('should extend middleware that the parent receives after the subclass is decorated', () => {
    const a = wrap('a');
    const b = wrap('b');
    const c = wrap('c');

    class Parent {
      property: string;
    }
    class Child extends Parent {
      @UseFieldMiddleware(b)
      @UseFieldMiddleware(c)
      declare property: string;
    }
    UseFieldMiddleware(a)(Parent.prototype, 'property');

    expect(getUseFieldMiddleware(Child.prototype, 'property')).toEqual([
      a,
      c,
      b,
    ]);
  });

  describe('when building the schema', () => {
    let schema: GraphQLSchema;

    beforeAll(async () => {
      @ObjectType()
      class MiddlewareModel {
        @UseFieldMiddleware(wrap('decorator'))
        @Field({ middleware: [wrap('option')] })
        property: string;

        @Field()
        @UseFieldMiddleware(wrap('getter'))
        get computed(): string {
          return 'value';
        }
      }

      @Resolver(() => MiddlewareModel)
      class MiddlewareModelResolver {
        @Query(() => MiddlewareModel)
        model() {
          return Object.assign(new MiddlewareModel(), { property: 'value' });
        }
      }

      const moduleRef = await Test.createTestingModule({
        imports: [GraphQLSchemaBuilderModule],
      }).compile();
      schema = await moduleRef
        .get(GraphQLSchemaFactory)
        .create([MiddlewareModelResolver], {
          fieldMiddleware: [wrap('global')],
        });
    });

    it('should run global, option and decorator middleware in this order', async () => {
      const result = await graphql({
        schema,
        source: '{ model { property computed } }',
        rootValue: { model: () => ({ property: 'value', computed: 'value' }) },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        model: {
          property: 'global(option(decorator(value)))',
          computed: 'global(getter(value))',
        },
      });
    });
  });

  describe('when a class decorates a member it does not declare with @Field()', () => {
    let schema: GraphQLSchema;

    beforeAll(async () => {
      @InterfaceType()
      abstract class Account {
        @Field(() => ID)
        id: string;

        @Field()
        email: string;
      }

      @InterfaceType()
      abstract class CustomerAccount extends Account {
        @UseFieldMiddleware(wrap('customer'))
        declare email: string;
      }

      @ObjectType({ implements: () => [CustomerAccount] })
      class Customer extends CustomerAccount {}

      @ObjectType()
      class VipCustomer extends Customer {
        @UseFieldMiddleware(wrap('vip'))
        declare email: string;
      }

      @ObjectType({ implements: () => [Account] })
      class Guest implements Account {
        id: string;

        @UseFieldMiddleware(wrap('guest'))
        email: string;
      }

      // Implements the interface that decorates the member without extending it
      @ObjectType({ implements: () => [CustomerAccount, Account] })
      class Member implements CustomerAccount {
        id: string;
        email: string;
      }

      @ObjectType()
      class VipMember extends Member {
        @UseFieldMiddleware(wrap('vip'))
        declare email: string;
      }

      @ObjectType({ implements: () => [CustomerAccount, Account] })
      class Reseller extends Account implements CustomerAccount {}

      // Inherits the field from its parent type, which does not implement
      // the interface that decorates the member
      @ObjectType({ implements: () => [CustomerAccount, Account] })
      class RegisteredGuest extends Guest implements CustomerAccount {}

      @ObjectType()
      class PickedReseller extends PickType(Reseller, ['email'] as const) {}

      const audited = wrap('audited');

      @InterfaceType({ implements: () => [Account] })
      abstract class AuditedAccount implements Account {
        id: string;

        @UseFieldMiddleware(audited)
        @Field()
        email: string;
      }

      // Lists the same middleware as the interface that declares the field
      @ObjectType({ implements: () => [AuditedAccount, Account] })
      class Auditor implements AuditedAccount {
        id: string;

        @UseFieldMiddleware(audited)
        email: string;
      }

      @ObjectType()
      class Person {
        @UseFieldMiddleware(wrap('parent'))
        @Field({ middleware: [wrap('option')] })
        name: string;
      }

      @ObjectType()
      class Employee extends Person {
        @UseFieldMiddleware(wrap('child'))
        declare name: string;
      }

      @Resolver()
      class AccountsResolver {
        @Query(() => Customer)
        customer() {
          return null;
        }

        @Query(() => VipCustomer)
        vipCustomer() {
          return null;
        }

        @Query(() => Guest)
        guest() {
          return null;
        }

        @Query(() => Member)
        member() {
          return null;
        }

        @Query(() => VipMember)
        vipMember() {
          return null;
        }

        @Query(() => Reseller)
        reseller() {
          return null;
        }

        @Query(() => RegisteredGuest)
        registeredGuest() {
          return null;
        }

        @Query(() => PickedReseller)
        pickedReseller() {
          return null;
        }

        @Query(() => Auditor)
        auditor() {
          return null;
        }

        @Query(() => Person)
        person() {
          return null;
        }

        @Query(() => Employee)
        employee() {
          return null;
        }
      }

      const moduleRef = await Test.createTestingModule({
        imports: [GraphQLSchemaBuilderModule],
      }).compile();
      schema = await moduleRef
        .get(GraphQLSchemaFactory)
        .create([AccountsResolver], {
          fieldMiddleware: [wrap('global')],
        });
    });

    it('should extend the middleware of the inherited field', async () => {
      const account = () => ({ id: '1', email: 'value' });
      const person = () => ({ name: 'value' });
      const result = await graphql({
        schema,
        source:
          '{ customer { email } vipCustomer { email } guest { email } person { name } employee { name } }',
        rootValue: {
          customer: account,
          vipCustomer: account,
          guest: account,
          person,
          employee: person,
        },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        customer: { email: 'global(customer(value))' },
        vipCustomer: { email: 'global(customer(vip(value)))' },
        guest: { email: 'global(guest(value))' },
        person: { name: 'global(option(parent(value)))' },
        employee: { name: 'global(option(parent(child(value))))' },
      });
    });

    it('should extend the middleware of a field inherited through an interface that the type does not extend', async () => {
      const account = () => ({ id: '1', email: 'value' });
      const result = await graphql({
        schema,
        source:
          '{ member { email } vipMember { email } reseller { email } registeredGuest { email } pickedReseller { email } }',
        rootValue: {
          member: account,
          vipMember: account,
          reseller: account,
          registeredGuest: account,
          pickedReseller: account,
        },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        member: { email: 'global(customer(value))' },
        vipMember: { email: 'global(customer(vip(value)))' },
        reseller: { email: 'global(customer(value))' },
        registeredGuest: { email: 'global(customer(guest(value)))' },
        pickedReseller: { email: 'global(customer(value))' },
      });
    });

    it('should run a middleware listed by several classes of a field once', async () => {
      const result = await graphql({
        schema,
        source: '{ auditor { email } }',
        rootValue: { auditor: () => ({ id: '1', email: 'value' }) },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        auditor: { email: 'global(audited(value))' },
      });
    });
  });

  it('should let a mapped type copy a class whose interfaces are not defined yet', () => {
    @ObjectType({ implements: () => [Named] })
    class Early {
      @UseFieldMiddleware(wrap('early'))
      @Field()
      name: string;
    }

    const Picked = PickType(Early, ['name'] as const);
    expect(getUseFieldMiddleware(Picked.prototype, 'name')).toHaveLength(1);

    @InterfaceType()
    abstract class Named {
      @Field()
      name: string;
    }
  });

  describe('when a subclass of a mapped type decorates a field declared by the CLI plugin metadata', () => {
    let schema: GraphQLSchema;

    beforeAll(async () => {
      // No "@Field()": the fields are known once the metadata is loaded
      @ObjectType()
      class Payslip {
        @UseFieldMiddleware(wrap('source'))
        salary: string;
      }

      @ObjectType()
      class PayslipSummary extends PickType(Payslip, ['salary'] as const) {
        @UseFieldMiddleware(wrap('summary'))
        declare salary: string;
      }

      @Resolver()
      class PayslipsResolver {
        @Query(() => Payslip)
        payslip() {
          return null;
        }

        @Query(() => PayslipSummary)
        payslipSummary() {
          return null;
        }
      }

      await new MetadataLoader().load({
        '@nestjs/graphql': {
          models: [
            [
              Promise.resolve({ Payslip, PayslipSummary }),
              {
                Payslip: { salary: { type: () => String } },
                PayslipSummary: { salary: { type: () => String } },
              },
            ],
          ],
        },
      });

      const moduleRef = await Test.createTestingModule({
        imports: [GraphQLSchemaBuilderModule],
      }).compile();
      schema = await moduleRef
        .get(GraphQLSchemaFactory)
        .create([PayslipsResolver], {
          fieldMiddleware: [wrap('global')],
        });
    });

    it('should extend the middleware of the source field', async () => {
      const payslip = () => ({ salary: 'value' });
      const result = await graphql({
        schema,
        source: '{ payslip { salary } payslipSummary { salary } }',
        rootValue: { payslip, payslipSummary: payslip },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        payslip: { salary: 'global(source(value))' },
        payslipSummary: { salary: 'global(source(summary(value)))' },
      });
    });
  });
});
