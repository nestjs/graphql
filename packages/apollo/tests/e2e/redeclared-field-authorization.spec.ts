import { ForbiddenException, INestApplication, Module } from '@nestjs/common';
import {
  Extensions,
  Field,
  FieldMiddleware,
  GraphQLModule,
  InterfaceType,
  Mutation,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  ApolloDriver,
  ApolloDriverConfig,
  ApolloFederationDriver,
} from '../../lib/index.js';

// The role check that the documentation describes for "@Extensions()"
const checkRole: FieldMiddleware = async ({ context, info }, next) => {
  const { extensions } = info.parentType.getFields()[info.fieldName];
  if (context.role !== extensions.role) {
    throw new ForbiddenException(`"${info.fieldName}" is forbidden`);
  }
  return next();
};

@InterfaceType()
abstract class Account {
  @Extensions({ role: 'admin' })
  @Field({ middleware: [checkRole] })
  secret: string;

  @Extensions({ role: 'admin' })
  @Field({ middleware: [checkRole] })
  resolved: string;
}

@ObjectType({ implements: () => [Account] })
class User implements Account {
  @Field()
  secret: string;

  @Field()
  resolved: string;
}

@Resolver(() => User)
class UsersResolver {
  private readonly value = Object.assign(new User(), {
    secret: 'value',
    resolved: 'value',
  });

  @Query(() => User)
  user() {
    return this.value;
  }

  @Query(() => Account)
  account() {
    return this.value;
  }

  @Query(() => [User])
  users() {
    return [this.value];
  }

  @Mutation(() => User)
  touchUser() {
    return this.value;
  }

  @ResolveField(() => String)
  resolved(@Parent() user: User) {
    return `resolver(${user.resolved})`;
  }
}

describe.each([
  ['ApolloDriver', ApolloDriver],
  ['ApolloFederationDriver', ApolloFederationDriver],
])('Role check of an interface field declared again (%s)', (_, driver) => {
  @Module({
    imports: [
      GraphQLModule.forRoot<ApolloDriverConfig>({
        driver,
        autoSchemaFile: true,
        context: ({ req }) => ({ role: req.headers['x-role'] }),
      }),
    ],
    providers: [UsersResolver],
  })
  class RedeclaredFieldsModule {}

  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [RedeclaredFieldsModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const send = async (query: string, role?: string) => {
    const { body } = await request(app.getHttpServer())
      .post('/graphql')
      .set(role ? { 'x-role': role } : {})
      .send({ query });
    return body;
  };

  it.each([
    ['the object type', '{ user { secret } }'],
    ['an alias', '{ user { alias: secret } }'],
    ['the interface', '{ account { secret } }'],
    ['a list', '{ users { secret } }'],
    ['a mutation payload', 'mutation { touchUser { secret } }'],
    ['a field resolver', '{ user { resolved } }'],
  ])('should refuse other callers through %s', async (_, query) => {
    const { data, errors } = await send(query);
    expect(data).toBeNull();
    expect(errors[0].message).toMatch(/is forbidden$/);
  });

  it('should allow a caller with the role', async () => {
    expect(await send('{ user { secret resolved } }', 'admin')).toEqual({
      data: { user: { secret: 'value', resolved: 'resolver(value)' } },
    });
  });
});
