import { INestApplication, Module } from '@nestjs/common';
import {
  GraphQLModule,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { delay, of, throwError } from 'rxjs';
import request from 'supertest';
import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';

describe('Field resolvers returning an Observable', () => {
  @Resolver('Item')
  class ItemResolver {
    @Query('item')
    item() {
      return { id: '1' };
    }

    // No parameter decorators, so no enhancers: takes the fast path
    @ResolveField('fast')
    fast() {
      return of('fast').pipe(delay(5));
    }

    // A parameter decorator: goes through the external context creator
    @ResolveField('withParent')
    withParent(@Parent() item: { id: string }) {
      return of(`parent ${item.id}`).pipe(delay(5));
    }

    @ResolveField('failing')
    failing() {
      return throwError(() => new Error('observable failed'));
    }

    @ResolveField('promised')
    promised() {
      return Promise.resolve('promised');
    }

    @ResolveField('plain')
    plain() {
      return 'plain';
    }
  }

  @Module({
    imports: [
      GraphQLModule.forRoot<ApolloDriverConfig>({
        driver: ApolloDriver,
        typeDefs: `
          type Item {
            id: ID!
            fast: String
            withParent: String
            failing: String
            promised: String
            plain: String
          }
          type Query { item: Item! }
        `,
      }),
    ],
    providers: [ItemResolver],
  })
  class AppModule {}

  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const query = async (source: string) => {
    const { body } = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: source })
      .expect(200);
    return body;
  };

  it('should resolve the value of an Observable, with or without parameter decorators', async () => {
    const body = await query('{ item { fast withParent } }');

    expect(body.errors).toBeUndefined();
    expect(body.data.item).toEqual({ fast: 'fast', withParent: 'parent 1' });
  });

  it('should report the error of an Observable that fails', async () => {
    const body = await query('{ item { id failing } }');

    expect(body.errors[0].message).toBe('observable failed');
    expect(body.errors[0].path).toEqual(['item', 'failing']);
  });

  it('should keep resolving plain values and Promises', async () => {
    const body = await query('{ item { plain promised } }');

    expect(body.errors).toBeUndefined();
    expect(body.data.item).toEqual({ plain: 'plain', promised: 'promised' });
  });
});
