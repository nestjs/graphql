import { Injectable, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GraphQLSchema } from 'graphql';
import {
  Args,
  Field,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  Mutation,
  ObjectType,
  Query,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';

/**
 * The resolvers explorer binds a root handler on every provider whose prototype still resolves to
 * it, and when a field is declared more than once along a chain of resolvers, the most derived
 * declaration is the one that runs (whatever the order the providers are scanned in). The schema
 * has to publish the arguments of that same declaration.
 *
 * Handlers are recorded once, the first time their class is loaded, so every case declares its own
 * classes.
 */

const nullableTenant = { type: () => String, nullable: true };
const requiredTenant = { type: () => String };

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) {
    return [items];
  }
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(
      (rest) => [item, ...rest],
    ),
  );
}

/** The middle class of a chain of three redeclares the query under another method name. */
function renamedRedeclarationFactory() {
  @Resolver({ isAbstract: true })
  abstract class ListResolver {
    @Query(() => String)
    products(@Args('tenant', nullableTenant) tenant?: string): string {
      return tenant;
    }
  }

  @Resolver({ isAbstract: true })
  abstract class TenantListResolver extends ListResolver {
    @Query(() => String, { name: 'products' })
    tenantProducts(@Args('tenant', requiredTenant) tenant: string): string {
      return tenant;
    }
  }

  @Resolver()
  class ProductsResolver extends TenantListResolver {}

  return { ProductsResolver };
}

/** The middle class overrides the method of a root class that is a provider itself. */
function registeredRootFactory() {
  @Resolver()
  class InvoicesResolver {
    @Query(() => String)
    invoices(@Args('tenant', nullableTenant) tenant?: string): string {
      return tenant;
    }

    @Mutation(() => String)
    archiveInvoices(@Args('tenant', nullableTenant) tenant?: string): string {
      return tenant;
    }
  }

  @Resolver({ isAbstract: true })
  abstract class TenantInvoicesResolver extends InvoicesResolver {
    @Query(() => String)
    override invoices(@Args('tenant', requiredTenant) tenant: string): string {
      return tenant;
    }

    @Mutation(() => String)
    override archiveInvoices(
      @Args('tenant', requiredTenant) tenant: string,
    ): string {
      return tenant;
    }
  }

  @Resolver()
  class PartnerInvoicesResolver extends TenantInvoicesResolver {}

  return { InvoicesResolver, PartnerInvoicesResolver };
}

/** A provider further down the chain overrides the handler under another field name. */
function overriddenFurtherDownFactory() {
  @Resolver()
  class ProductsResolver {
    @Query(() => String)
    products(@Args('tenant', nullableTenant) tenant?: string): string {
      return tenant;
    }
  }

  @Resolver({ isAbstract: true })
  abstract class TenantProductsResolver extends ProductsResolver {
    @Query(() => String)
    override products(@Args('tenant', requiredTenant) tenant: string): string {
      return tenant;
    }
  }

  @Resolver()
  class PartnerProductsResolver extends TenantProductsResolver {}

  @Resolver()
  class PartnerExportResolver extends PartnerProductsResolver {
    @Query(() => String, { name: 'exportProducts' })
    override products(@Args('tenant', requiredTenant) tenant: string): string {
      return tenant;
    }
  }

  return {
    ProductsResolver,
    PartnerProductsResolver,
    PartnerExportResolver,
  };
}

/** The provider that inherits the stricter handler records no resolver class metadata. */
function leafWithoutClassMetadataFactory(
  leaf: 'typed by name' | 'undecorated',
) {
  @ObjectType()
  class Document {
    @Field()
    title: string;
  }

  @Resolver()
  class CatalogResolver {
    @Query(() => [Document])
    documents(@Args('owner', nullableTenant) owner?: string): Document[] {
      return [{ title: owner }];
    }
  }

  @Resolver({ isAbstract: true })
  abstract class OwnedDocumentsResolver extends CatalogResolver {
    @Query(() => [Document])
    override documents(@Args('owner', requiredTenant) owner: string) {
      return [{ title: owner }];
    }
  }

  let DocumentsResolver: Type<unknown>;
  if (leaf === 'typed by name') {
    @Resolver('Document')
    class NameTypedDocumentsResolver extends OwnedDocumentsResolver {}
    DocumentsResolver = NameTypedDocumentsResolver;
  } else {
    @Injectable()
    class UndecoratedDocumentsResolver extends OwnedDocumentsResolver {}
    DocumentsResolver = UndecoratedDocumentsResolver;
  }

  return { CatalogResolver, DocumentsResolver };
}

/** The documented generic base resolver: an abstract class created per entity. */
function genericBaseResolverFactory() {
  @ObjectType()
  class Recipe {
    @Field()
    title: string;
  }

  function BaseResolver<T>(classRef: Type<T>): any {
    @Resolver({ isAbstract: true })
    abstract class BaseResolverHost {
      @Query(() => [classRef], { name: `findAll${classRef.name}` })
      findAll(@Args('take', { type: () => String }) _take: string): T[] {
        return [];
      }
    }
    return BaseResolverHost;
  }

  @Resolver(() => Recipe)
  class RecipesResolver extends BaseResolver(Recipe) {}

  return { RecipesResolver };
}

describe('TypeMetadataStorage - root field redeclared along a chain of resolvers', () => {
  let schemaFactory: GraphQLSchemaFactory;

  const argType = (
    schema: GraphQLSchema,
    field: string,
    arg: string,
    root: 'Query' | 'Mutation' = 'Query',
  ) => {
    const type =
      root === 'Query' ? schema.getQueryType() : schema.getMutationType();
    return type
      .getFields()
      [field]?.args.find(({ name }) => name === arg)
      ?.type.toString();
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schemaFactory = moduleRef.get(GraphQLSchemaFactory);
  });

  afterEach(() => {
    TypeMetadataStorage.clear();
  });

  it('should publish a query redeclared under another method name with the most derived declaration', async () => {
    const { ProductsResolver } = renamedRedeclarationFactory();
    const schema = await schemaFactory.create([ProductsResolver]);

    expect(argType(schema, 'products', 'tenant')).toBe('String!');
  });

  it.each(
    permutations(['InvoicesResolver', 'PartnerInvoicesResolver'] as const),
  )(
    'should publish an override of a registered root resolver with the most derived declaration (%s, %s)',
    async (...order) => {
      const resolvers = registeredRootFactory();
      const schema = await schemaFactory.create(
        order.map((name) => resolvers[name]),
      );

      expect(argType(schema, 'invoices', 'tenant')).toBe('String!');
      expect(argType(schema, 'archiveInvoices', 'tenant', 'Mutation')).toBe(
        'String!',
      );
    },
  );

  it.each(
    permutations([
      'ProductsResolver',
      'PartnerProductsResolver',
      'PartnerExportResolver',
    ] as const),
  )(
    'should publish a handler that a provider further down overrides from the provider that still runs it (%s, %s, %s)',
    async (...order) => {
      const resolvers = overriddenFurtherDownFactory();
      const schema = await schemaFactory.create(
        order.map((name) => resolvers[name]),
      );

      expect(argType(schema, 'products', 'tenant')).toBe('String!');
      expect(argType(schema, 'exportProducts', 'tenant')).toBe('String!');
    },
  );

  it.each([
    ['typed by name', false],
    ['typed by name', true],
    ['undecorated', false],
    ['undecorated', true],
  ] as const)(
    'should publish the handler a provider %s inherits (leaf first: %s)',
    async (leaf, leafFirst) => {
      const { CatalogResolver, DocumentsResolver } =
        leafWithoutClassMetadataFactory(leaf);
      const schema = await schemaFactory.create(
        leafFirst
          ? [DocumentsResolver, CatalogResolver]
          : [CatalogResolver, DocumentsResolver],
      );

      expect(argType(schema, 'documents', 'owner')).toBe('String!');
    },
  );

  it('should publish the queries of a generic abstract base resolver', async () => {
    const { RecipesResolver } = genericBaseResolverFactory();
    const schema = await schemaFactory.create([RecipesResolver]);

    expect(argType(schema, 'findAllRecipe', 'take')).toBe('String!');
  });

  it('should publish a handler two providers inherit once', async () => {
    @Resolver({ isAbstract: true })
    abstract class ListResolver {
      @Query(() => String)
      products(@Args('tenant', requiredTenant) tenant: string): string {
        return tenant;
      }
    }

    @Resolver()
    class ProductsResolver extends ListResolver {}

    @Injectable()
    class ProductsExportResolver extends ListResolver {}

    const schema = await schemaFactory.create(
      [ProductsResolver, ProductsExportResolver],
      { noDuplicatedFields: true },
    );

    expect(argType(schema, 'products', 'tenant')).toBe('String!');
  });

  it('should still refuse a redeclared field with "noDuplicatedFields"', async () => {
    const { ProductsResolver } = renamedRedeclarationFactory();

    await expect(
      schemaFactory.create([ProductsResolver], { noDuplicatedFields: true }),
    ).rejects.toThrow('products');
  });
});
