import { ApolloServer } from '@apollo/server';
import { ApolloServerPluginInlineTraceDisabled } from '@apollo/server/plugin/disabled';
import {
  CanActivate,
  ForbiddenException,
  INestApplication,
  Injectable,
  Module,
  UseGuards,
} from '@nestjs/common';
import {
  Field,
  FieldMiddleware,
  GraphQLModule,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import assert from 'assert';
import {
  ApolloDriver,
  ApolloDriverConfig,
  ApolloFederationDriver,
} from '../../lib/index.js';
import { expectSingleResult } from '../utils/assertion-utils.js';

const alice = { id: '1', email: 'alice@example.com', phone: '555-0100' };

const deny: FieldMiddleware = () => {
  throw new ForbiddenException('Forbidden resource');
};

@Injectable()
class DenyGuard implements CanActivate {
  canActivate(): boolean {
    throw new ForbiddenException('Forbidden resource');
  }
}

// Declared first, so that it is the first "User" of the metadata storage
@ObjectType('User', { registerIn: () => AdminModule })
class AdminUser {
  @Field()
  id: string;

  @Field()
  email: string;

  @Field()
  phone: string;
}

@Resolver(() => AdminUser)
class AdminUsersResolver {
  @Query(() => [AdminUser])
  allUsers(): AdminUser[] {
    return [alice];
  }
}

@Module({ providers: [AdminUsersResolver] })
class AdminModule {}

@ObjectType({ registerIn: () => PublicModule })
class Profile {
  @Field()
  id: string;

  @Field()
  email: string;
}

@ObjectType('User', { registerIn: () => PublicModule })
class PublicUser extends Profile {
  @Field({ middleware: [deny] })
  phone: string;
}

@Resolver(() => Profile)
class ProfilesResolver {
  @Query(() => Profile)
  profile(): Profile {
    return alice;
  }

  @ResolveField(() => String)
  @UseGuards(DenyGuard)
  email(@Parent() profile: Profile): string {
    return profile.email;
  }
}

@Resolver(() => PublicUser)
class PublicUsersResolver {
  @Query(() => [PublicUser])
  users(): PublicUser[] {
    return [alice];
  }

  @ResolveField(() => String)
  phone(@Parent() user: PublicUser): string {
    return user.phone;
  }
}

@Module({ providers: [ProfilesResolver, PublicUsersResolver, DenyGuard] })
class PublicModule {}

// An abstract base class named like a concrete type of the schema
@ObjectType('Member', { isAbstract: true, registerIn: () => MembersModule })
class BaseMember {
  @Field()
  id: string;

  @Field()
  email: string;
}

@ObjectType('Member', { registerIn: () => MembersModule })
class PublicMember extends BaseMember {}

@ObjectType('Staff', { registerIn: () => MembersModule })
class Staff extends BaseMember {}

@Resolver(() => BaseMember)
class BaseMembersResolver {
  @ResolveField(() => String)
  @UseGuards(DenyGuard)
  email(@Parent() member: BaseMember): string {
    return member.email;
  }
}

@Resolver()
class MembersResolver {
  @Query(() => PublicMember)
  member(): PublicMember {
    return alice;
  }

  @Query(() => Staff)
  staff(): Staff {
    return alice;
  }
}

@Module({ providers: [BaseMembersResolver, MembersResolver, DenyGuard] })
class MembersModule {}

describe.each([
  ['code-first', ApolloDriver],
  ['federation code-first', ApolloFederationDriver],
])('%s with a type named like a type of another module', (_, driver) => {
  let app: INestApplication;
  let apolloClient: ApolloServer;

  const createApp = async (include: Function[]) => {
    const module = await Test.createTestingModule({
      imports: [
        AdminModule,
        PublicModule,
        MembersModule,
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver,
          autoSchemaFile: true,
          include,
          fieldResolverEnhancers: ['guards'],
          includeStacktraceInErrorResponses: false,
          plugins: [ApolloServerPluginInlineTraceDisabled()],
        }),
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    const graphqlModule = app.get<GraphQLModule<ApolloDriver>>(GraphQLModule);
    apolloClient = graphqlModule.graphQlAdapter?.instance;
  };

  afterEach(async () => {
    await app.close();
  });

  async function expectForbidden(query: string) {
    const response = await apolloClient.executeOperation({ query });
    assert(response.body.kind === 'single');
    const { data, errors } = response.body.singleResult;
    expect(data).toBeNull();
    expect(errors?.map((error) => error.message)).toEqual([
      'Forbidden resource',
    ]);
  }

  it('should apply the guards of the field resolver that the type inherits from its own parent class', async () => {
    await createApp([PublicModule]);
    await expectForbidden('{ users { email } }');
  });

  it('should apply the field middleware that the type itself declares', async () => {
    await createApp([PublicModule]);
    await expectForbidden('{ users { phone } }');
  });

  it('should not apply them to the type of the other module', async () => {
    await createApp([AdminModule]);
    const response = await apolloClient.executeOperation({
      query: '{ allUsers { email phone } }',
    });
    expectSingleResult(response).toEqual({
      allUsers: [{ email: alice.email, phone: alice.phone }],
    });
  });

  it('should apply the guards of the field resolver of an abstract parent class named like another type', async () => {
    await createApp([MembersModule]);
    await expectForbidden('{ staff { email } }');
    await expectForbidden('{ member { email } }');
  });
});
