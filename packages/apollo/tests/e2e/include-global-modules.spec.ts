import {
  CanActivate,
  Global,
  INestApplication,
  Injectable,
  Module,
  UseGuards,
} from '@nestjs/common';
import {
  Field,
  GraphQLModule,
  Int,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';

@Resolver()
class AuditResolver {
  @Query(() => String)
  lastAuditEntry() {
    return 'internal';
  }
}

@Global()
@Module({ providers: [AuditResolver] })
class AuditModule {}

@Resolver()
class CatalogResolver {
  @Query(() => String)
  lastProduct() {
    return 'public';
  }
}

@Module({ providers: [CatalogResolver] })
class CatalogModule {}

describe('GraphQL - "include" and global modules', () => {
  let app: INestApplication;

  const createApp = async (include: Function[]) => {
    const module = await Test.createTestingModule({
      imports: [
        AuditModule,
        CatalogModule,
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          autoSchemaFile: true,
          include,
        }),
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  };

  const query = (query: string) =>
    request(app.getHttpServer()).post('/graphql').send({ query });

  afterEach(async () => {
    await app.close();
  });

  it('should not expose the resolvers of a global module that is not included', async () => {
    await createApp([CatalogModule]);

    expect((await query('{ lastProduct }')).body).toEqual({
      data: { lastProduct: 'public' },
    });
    const { body } = await query('{ lastAuditEntry }');
    expect(body.data).toBeUndefined();
    expect(body.errors[0].message).toBe(
      'Cannot query field "lastAuditEntry" on type "Query".',
    );
  });

  it('should expose the resolvers of a global module that is included', async () => {
    await createApp([CatalogModule, AuditModule]);

    expect((await query('{ lastAuditEntry }')).body).toEqual({
      data: { lastAuditEntry: 'internal' },
    });
  });
});

@ObjectType()
class Supplier {
  @Field()
  name: string;

  @Field(() => Int)
  discount: number;
}

@Injectable()
class DenyGuard implements CanActivate {
  canActivate() {
    return false;
  }
}

@Resolver(() => Supplier)
class SupplierFieldsResolver {
  @ResolveField()
  @UseGuards(DenyGuard)
  discount(@Parent() supplier: Supplier) {
    return supplier.discount;
  }
}

@Global()
@Module({ providers: [SupplierFieldsResolver] })
class SupplierFieldsModule {}

@Resolver()
class SuppliersResolver {
  @Query(() => [Supplier])
  suppliers(): Supplier[] {
    return [{ name: 'Acme', discount: 15 }];
  }
}

@Module({ imports: [SupplierFieldsModule], providers: [SuppliersResolver] })
class SuppliersModule {}

describe('GraphQL - "include" and global modules imported explicitly', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuditModule,
        SuppliersModule,
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          autoSchemaFile: true,
          include: [SuppliersModule],
          fieldResolverEnhancers: ['guards'],
        }),
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  const query = (query: string) =>
    request(app.getHttpServer()).post('/graphql').send({ query });

  afterEach(async () => {
    await app.close();
  });

  it('should bind the resolvers of a global module that an included module imports', async () => {
    const { body } = await query('{ suppliers { name discount } }');
    expect(body.data).toBeNull();
    expect(body.errors[0].message).toBe('Forbidden resource');
  });

  it('should still leave out the global modules that are not imported', async () => {
    const { body } = await query('{ lastAuditEntry }');
    expect(body.errors[0].message).toBe(
      'Cannot query field "lastAuditEntry" on type "Query".',
    );
  });
});
