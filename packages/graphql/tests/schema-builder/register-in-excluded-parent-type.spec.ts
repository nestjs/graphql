import { Test } from '@nestjs/testing';
import { printSchema } from 'graphql';
import {
  BuildSchemaOptions,
  Field,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  InterfaceType,
  ObjectType,
  Query,
  Resolver,
  TypeMetadataStorage,
} from '../../lib/index.js';

class PublicModule {}
class AdminModule {}

@InterfaceType({ registerIn: () => AdminModule })
abstract class Audited {
  @Field()
  auditedAt: string;
}

@ObjectType({ implements: () => Audited, registerIn: () => AdminModule })
class AdminUser implements Audited {
  @Field()
  auditedAt: string;

  @Field()
  email: string;
}

@ObjectType()
class PublicUser extends AdminUser {
  @Field()
  name: string;
}

@ObjectType({ registerIn: () => AdminModule })
class Audit {
  @Field()
  by: string;
}

@ObjectType({ registerIn: () => AdminModule })
class AdminProfile {
  @Field(() => Audit)
  audit: Audit;

  @Field()
  email: string;
}

@ObjectType()
class PublicProfile extends AdminProfile {
  @Field()
  name: string;
}

@ObjectType({ isAbstract: true, registerIn: () => AdminModule })
abstract class AdminEntity {
  @Field(() => Audit)
  audit: Audit;
}

@InterfaceType()
abstract class Listing extends AdminEntity {
  @Field()
  title: string;
}

@ObjectType({ implements: () => Listing })
class PublicListing implements Listing {
  audit: Audit;

  @Field()
  title: string;
}

@Resolver()
class PublicListingsResolver {
  @Query(() => Listing)
  listing(): Listing {
    return null;
  }

  @Query(() => PublicListing)
  publicListing(): PublicListing {
    return null;
  }
}

@Resolver()
class PublicUsersResolver {
  @Query(() => PublicUser)
  publicUser(): PublicUser {
    return null;
  }
}

@Resolver()
class PublicProfilesResolver {
  @Query(() => PublicProfile)
  publicProfile(): PublicProfile {
    return null;
  }
}

// A parent class registered in a module that "include" leaves out is not a
// type of the schema: the types that extend it build without what it declares.
describe('A type whose parent class "registerIn" keeps out of the schema', () => {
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

  const create = (resolver: Function) =>
    schemaFactory.create([resolver], {
      includeModules: [PublicModule],
    } as BuildSchemaOptions);

  it('should not inherit the interfaces of the parent class', async () => {
    const schema = await create(PublicUsersResolver);
    expect(printSchema(schema)).toBe(
      [
        'type PublicUser {',
        '  name: String!',
        '}',
        '',
        'type Query {',
        '  publicUser: PublicUser!',
        '}',
      ].join('\n'),
    );
  });

  it('should not inherit the fields of the parent class', async () => {
    const schema = await create(PublicProfilesResolver);
    expect(printSchema(schema)).toBe(
      [
        'type PublicProfile {',
        '  name: String!',
        '}',
        '',
        'type Query {',
        '  publicProfile: PublicProfile!',
        '}',
      ].join('\n'),
    );
  });

  it('should not pass the fields of the parent class of an interface to its implementations', async () => {
    const schema = await create(PublicListingsResolver);
    expect(printSchema(schema)).toBe(
      [
        'interface Listing {',
        '  title: String!',
        '}',
        '',
        'type PublicListing implements Listing {',
        '  title: String!',
        '}',
        '',
        'type Query {',
        '  listing: Listing!',
        '  publicListing: PublicListing!',
        '}',
      ].join('\n'),
    );
  });
});
