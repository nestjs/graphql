import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';
import {
  Catch,
  INestApplication,
  Inject,
  Injectable,
  Module,
  Scope,
  UseFilters,
} from '@nestjs/common';
import { APP_FILTER, REQUEST } from '@nestjs/core';
import {
  CONTEXT,
  GqlExceptionFilter,
  GraphQLModule,
  Query,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { GraphQLError } from 'graphql';
import request from 'supertest';

class ProviderCreationException extends Error {}
class ConstructorException extends Error {}

@Catch(ProviderCreationException)
class GlobalCreationFilter implements GqlExceptionFilter {
  catch() {
    return new GraphQLError('caught by global filter');
  }
}

@Catch(ConstructorException)
class ResolverCreationFilter implements GqlExceptionFilter {
  catch() {
    return new GraphQLError('caught by resolver filter');
  }
}

@Resolver()
class FactoryResolver {
  constructor(@Inject('FAILING_FACTORY') private readonly failing: unknown) {}

  @Query(() => Boolean)
  viaFactory(): boolean {
    return true;
  }
}

@Injectable({ scope: Scope.REQUEST })
class FailingService {
  constructor(@Inject(REQUEST) _req: unknown) {
    throw new ConstructorException('constructor failed');
  }
}

@Resolver()
@UseFilters(ResolverCreationFilter)
class ConstructorResolver {
  constructor(private readonly failing: FailingService) {}

  @Query(() => Boolean)
  viaConstructor(): boolean {
    return true;
  }
}

@Resolver()
class UnfilteredResolver {
  constructor(
    @Inject('UNFILTERED_FACTORY') private readonly failing: unknown,
  ) {}

  @Query(() => Boolean)
  viaUnfiltered(): boolean {
    return true;
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
    }),
  ],
  providers: [
    {
      provide: 'FAILING_FACTORY',
      scope: Scope.REQUEST,
      inject: [REQUEST],
      useFactory: () => {
        throw new ProviderCreationException('factory failed');
      },
    },
    {
      provide: 'UNFILTERED_FACTORY',
      scope: Scope.REQUEST,
      useFactory: () => {
        throw new Error('no filter for this one');
      },
    },
    FailingService,
    UnfilteredResolver,
    FactoryResolver,
    ConstructorResolver,
    { provide: APP_FILTER, useClass: GlobalCreationFilter },
  ],
})
class AppModule {}

describe('Request-scoped provider creation errors (#1069)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('routes a request-scoped factory error through global filters', async () => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ viaFactory }' });
    expect(res.body.data).toBeNull();
    expect(res.body.errors[0].message).toBe('caught by global filter');
  });

  it('routes a request-scoped constructor error through resolver filters', async () => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ viaConstructor }' });
    expect(res.body.data).toBeNull();
    expect(res.body.errors[0].message).toBe('caught by resolver filter');
  });

  it('keeps the original error when no filter matches', async () => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ viaUnfiltered }' });
    expect(res.body.data).toBeNull();
    expect(res.body.errors[0].message).toBe('no filter for this one');
  });
});

class RequestScopedFilterException extends Error {}
class TransientFilterException extends Error {}
class GlobalScopedFilterException extends Error {}

// Request-scoped, as it depends on a request-scoped provider
@Catch(RequestScopedFilterException)
class RequestScopedCreationFilter implements GqlExceptionFilter {
  constructor(
    @Inject(CONTEXT)
    private readonly context: { req: { headers: Record<string, string> } },
  ) {}

  catch() {
    const requestId = this.context.req.headers['x-request-id'];
    return new GraphQLError(`caught by request-scoped filter (${requestId})`);
  }
}

@Injectable({ scope: Scope.TRANSIENT })
@Catch(TransientFilterException)
class TransientCreationFilter implements GqlExceptionFilter {
  catch() {
    return new GraphQLError('caught by transient filter');
  }
}

@Injectable({ scope: Scope.REQUEST })
@Catch(GlobalScopedFilterException)
class GlobalScopedCreationFilter implements GqlExceptionFilter {
  catch() {
    return new GraphQLError('caught by global request-scoped filter');
  }
}

// Cannot be instantiated for the request either
@Catch(RequestScopedFilterException)
class UnavailableCreationFilter implements GqlExceptionFilter {
  constructor(@Inject('UNAVAILABLE_FACTORY') _failing: unknown) {}

  catch() {
    return new GraphQLError('caught by unavailable filter');
  }
}

@Resolver()
@UseFilters(RequestScopedCreationFilter)
class RequestScopedFilterResolver {
  constructor(
    @Inject('REQUEST_SCOPED_FILTER_FACTORY') private readonly failing: unknown,
  ) {}

  @Query(() => Boolean)
  viaRequestScopedFilter(): boolean {
    return true;
  }
}

@Resolver()
class TransientFilterResolver {
  constructor(
    @Inject('TRANSIENT_FILTER_FACTORY') private readonly failing: unknown,
  ) {}

  @Query(() => Boolean)
  @UseFilters(TransientCreationFilter)
  viaTransientFilter(): boolean {
    return true;
  }
}

@Resolver()
class GlobalScopedFilterResolver {
  constructor(
    @Inject('GLOBAL_SCOPED_FILTER_FACTORY') private readonly failing: unknown,
  ) {}

  @Query(() => Boolean)
  viaGlobalScopedFilter(): boolean {
    return true;
  }
}

@Resolver()
@UseFilters(RequestScopedCreationFilter, UnavailableCreationFilter)
class UnavailableFilterResolver {
  constructor(
    @Inject('UNAVAILABLE_FACTORY') private readonly failing: unknown,
  ) {}

  @Query(() => Boolean)
  viaUnavailableFilter(): boolean {
    return true;
  }
}

const failingFactory = (provide: string, error: () => Error) => ({
  provide,
  scope: Scope.REQUEST,
  useFactory: () => {
    throw error();
  },
});

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
    }),
  ],
  providers: [
    failingFactory(
      'REQUEST_SCOPED_FILTER_FACTORY',
      () => new RequestScopedFilterException('factory failed'),
    ),
    failingFactory(
      'TRANSIENT_FILTER_FACTORY',
      () => new TransientFilterException('factory failed'),
    ),
    failingFactory(
      'GLOBAL_SCOPED_FILTER_FACTORY',
      () => new GlobalScopedFilterException('factory failed'),
    ),
    failingFactory(
      'UNAVAILABLE_FACTORY',
      () => new RequestScopedFilterException('factory failed'),
    ),
    RequestScopedFilterResolver,
    TransientFilterResolver,
    GlobalScopedFilterResolver,
    UnavailableFilterResolver,
    { provide: APP_FILTER, useClass: GlobalScopedCreationFilter },
  ],
})
class NonStaticFiltersAppModule {}

describe('Request-scoped provider creation errors and non-static filters', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [NonStaticFiltersAppModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('routes a creation error through a request-scoped resolver filter', async () => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .set('x-request-id', '42')
      .send({ query: '{ viaRequestScopedFilter }' });
    expect(res.body.data).toBeNull();
    expect(res.body.errors[0].message).toBe(
      'caught by request-scoped filter (42)',
    );
  });

  it('routes a creation error through a transient method filter', async () => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ viaTransientFilter }' });
    expect(res.body.data).toBeNull();
    expect(res.body.errors[0].message).toBe('caught by transient filter');
  });

  it('routes a creation error through a request-scoped global filter', async () => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ viaGlobalScopedFilter }' });
    expect(res.body.data).toBeNull();
    expect(res.body.errors[0].message).toBe(
      'caught by global request-scoped filter',
    );
  });

  it('leaves out a filter that cannot be instantiated for the request', async () => {
    const res = await request(app.getHttpServer())
      .post('/graphql')
      .set('x-request-id', '43')
      .send({ query: '{ viaUnavailableFilter }' });
    expect(res.body.data).toBeNull();
    expect(res.body.errors[0].message).toBe(
      'caught by request-scoped filter (43)',
    );
  });
});
