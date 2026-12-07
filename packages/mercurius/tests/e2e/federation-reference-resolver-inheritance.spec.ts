import {
  CanActivate,
  ForbiddenException,
  INestApplication,
  Injectable,
  Module,
  UseGuards,
} from '@nestjs/common';
import {
  Directive,
  Field,
  GraphQLModule,
  ID,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  ResolveReference,
  Resolver,
} from '@nestjs/graphql';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { MercuriusFederationDriver } from '../../lib/drivers/index.js';
import { MercuriusDriverConfig } from '../../lib/interfaces/mercurius-driver-config.interface.js';

const records = [{ id: '1', phone: '555-0101' }];

@Injectable()
class DenyGuard implements CanActivate {
  canActivate(): boolean {
    throw new ForbiddenException('Forbidden resource');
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
class VipCustomer extends Customer {}

@Resolver(() => Customer)
class CustomersResolver {
  @Query(() => [Customer])
  customers() {
    return records;
  }

  @Query(() => [VipCustomer])
  vipCustomers() {
    return records;
  }

  @ResolveReference()
  @UseGuards(DenyGuard)
  resolveReference(reference: { id: string }) {
    return records.find((record) => record.id === reference.id);
  }

  @ResolveField(() => String)
  phone(@Parent() customer: Customer) {
    return records.find((record) => record.id === customer.id)?.phone;
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<MercuriusDriverConfig>({
      driver: MercuriusFederationDriver,
      autoSchemaFile: true,
      fieldResolverEnhancers: ['guards'],
    }),
  ],
  providers: [CustomersResolver, DenyGuard],
})
class ReferenceResolverInheritanceModule {}

describe('Federation (Mercurius) - inherited reference resolvers', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ReferenceResolverInheritanceModule],
    }).compile();
    app = module.createNestApplication(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['Customer', 'VipCustomer'])(
    'should apply the guards of the reference resolver to a reference to %s',
    async (typename) => {
      const { body } = await request(app.getHttpServer())
        .post('/graphql')
        .send({
          query: `query ($representations: [_Any!]!) {
            _entities(representations: $representations) {
              ... on ${typename} { phone }
            }
          }`,
          variables: { representations: [{ __typename: typename, id: '1' }] },
        });
      expect(body.data).toEqual({ _entities: [null] });
      expect(body.errors?.map((error) => error.message)).toEqual([
        'Forbidden resource',
      ]);
    },
  );
});
