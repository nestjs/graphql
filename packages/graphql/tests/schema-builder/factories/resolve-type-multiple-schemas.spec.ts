import { mapSchema, MapperKind } from '@graphql-tools/utils';
import { Test } from '@nestjs/testing';
import {
  graphql,
  GraphQLInterfaceType,
  GraphQLResolveInfo,
  GraphQLSchema,
} from 'graphql';
import {
  BuildSchemaOptions,
  createUnionType,
  Field,
  FieldMiddleware,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  ID,
  InterfaceType,
  ObjectType,
  Query,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';

/**
 * One process can build several schemas (e.g. `GraphQLModule.forRoot()` per
 * endpoint, with `include`). The "resolveType" functions of a schema must
 * resolve values with the types that schema was generated from, also after
 * another schema was generated.
 */

class StorefrontModule {}
class AdminModule {}

const signedInOnly: FieldMiddleware = async () => 'hidden';

// No "registerIn", so it is generated for every schema.
@ObjectType()
class Product {
  @Field()
  name: string;
}

@ObjectType({ registerIn: () => StorefrontModule })
class Promotion {
  @Field()
  name: string;
}

@InterfaceType({ registerIn: () => StorefrontModule })
abstract class Offer {
  @Field()
  name: string;
}

@ObjectType({ implements: () => [Offer], registerIn: () => StorefrontModule })
class Coupon implements Offer {
  name: string;
}

const SearchResult = createUnionType({
  name: 'SearchResult',
  types: () => [Product, Promotion] as const,
  registerIn: () => StorefrontModule,
});

const Featured = createUnionType({
  name: 'Featured',
  types: () => [Product, Promotion] as const,
  resolveType: (value: Product | Promotion) =>
    value instanceof Promotion ? Promotion : Product,
  registerIn: () => StorefrontModule,
});

@InterfaceType()
abstract class Person {
  @Field(() => ID)
  id: string;

  @Field()
  email: string;
}

@ObjectType({ implements: () => [Person] })
class User extends Person {}

// Implements `Person` through its parent class only.
@ObjectType()
class StaffUser extends User {
  @Field({ middleware: [signedInOnly] })
  declare email: string;
}

// Not part of the storefront schema, but named like a type that is.
@ObjectType('User', { registerIn: () => AdminModule })
class AdminUser extends StaffUser {
  @Field()
  lastLoginIp: string;
}

// Generated for every schema, but referenced by no field and not an
// implementation of `Person` (its parent class is not an object type), so it
// is not part of the storefront schema. It is named like a type that is.
class StaffUserRecord extends StaffUser {}

@ObjectType('User')
class LegacyUser extends StaffUserRecord {}

@Resolver()
class StorefrontResolver {
  @Query(() => [SearchResult])
  search(): Array<typeof SearchResult> {
    return null;
  }

  @Query(() => [Featured])
  featured(): Array<typeof Featured> {
    return null;
  }

  @Query(() => Offer)
  offer(): Offer {
    return null;
  }

  @Query(() => Person)
  person(): Person {
    return null;
  }

  @Query(() => [StaffUser])
  staff(): StaffUser[] {
    return null;
  }
}

@Resolver()
class AdminResolver {
  @Query(() => AdminUser)
  admin(): AdminUser {
    return null;
  }
}

describe('resolveType of a schema generated before another one', () => {
  let schema: GraphQLSchema;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    const schemaFactory = moduleRef.get(GraphQLSchemaFactory);
    const createSchema = (resolver: Function, includeModule: Function) =>
      schemaFactory.create([resolver], {
        includeModules: [includeModule],
      } as BuildSchemaOptions);

    schema = await createSchema(StorefrontResolver, StorefrontModule);
    // Generated last, without the types registered in "StorefrontModule".
    await createSchema(AdminResolver, AdminModule);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  const create = <T extends object>(type: new () => T, name: string) =>
    Object.assign(new type(), { name });
  const createPerson = <T extends object>(type: new () => T) =>
    Object.assign(new type(), { id: '1', email: 'secret' });

  it('should resolve union members with the default "resolveType"', async () => {
    const result = await graphql({
      schema,
      source: '{ search { __typename } }',
      rootValue: {
        search: () => [create(Product, 'shoes'), create(Promotion, 'sale')],
      },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      search: [{ __typename: 'Product' }, { __typename: 'Promotion' }],
    });
  });

  it('should resolve union members with a "resolveType" returning a class', async () => {
    const result = await graphql({
      schema,
      source: '{ featured { __typename } }',
      rootValue: {
        featured: () => [create(Product, 'shoes'), create(Promotion, 'sale')],
      },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      featured: [{ __typename: 'Product' }, { __typename: 'Promotion' }],
    });
  });

  it('should resolve interface implementations with the default "resolveType"', async () => {
    const result = await graphql({
      schema,
      source: '{ offer { __typename name } }',
      rootValue: { offer: () => create(Coupon, 'WELCOME') },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      offer: { __typename: 'Coupon', name: 'WELCOME' },
    });
  });

  it('should not resolve a value to a class outside the schema that shares a type name', async () => {
    expect(schema.getType('StaffUser')).toBeDefined();

    const result = await graphql({
      schema,
      source: '{ person { __typename email } }',
      rootValue: { person: () => createPerson(AdminUser) },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      person: { __typename: 'StaffUser', email: 'hidden' },
    });
  });

  it.each([
    ['generated', () => schema],
    ['copied', () => mapSchema(schema)],
  ])(
    'should not resolve a value to a class of the schema generation that is not in the schema (%s schema)',
    async (_, getSchema) => {
      const result = await graphql({
        // A served schema is a copy (rebuilt from the generated one), so its
        // types are matched with the generated ones by name.
        schema: getSchema(),
        source: '{ person { __typename email } }',
        rootValue: { person: () => createPerson(LegacyUser) },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        person: { __typename: 'StaffUser', email: 'hidden' },
      });
    },
  );

  describe('when a transform renames the interface', () => {
    const renameInterface = () =>
      mapSchema(schema, {
        [MapperKind.INTERFACE_TYPE]: (type) =>
          type.name === 'Person'
            ? new GraphQLInterfaceType({ ...type.toConfig(), name: 'Contact' })
            : type,
      });

    it('should resolve a value to its most derived class', async () => {
      const result = await graphql({
        schema: renameInterface(),
        source: '{ person { __typename email } }',
        rootValue: { person: () => createPerson(StaffUser) },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        person: { __typename: 'StaffUser', email: 'hidden' },
      });
    });

    it.each([
      ['StaffUser', StaffUser],
      ['User', User],
      ['StaffUser', LegacyUser],
    ])(
      'should resolve a value to its most derived class without the abstract type argument (%s)',
      (typename, type) => {
        // graphql-jit does not pass the abstract type to "resolveType"
        const renamedSchema = renameInterface();
        const contact = renamedSchema.getType(
          'Contact',
        ) as GraphQLInterfaceType;
        const info = { schema: renamedSchema } as GraphQLResolveInfo;

        expect(
          contact.resolveType(createPerson(type), {}, info, undefined),
        ).toBe(typename);
      },
    );
  });
});
