import { INestApplication, Module } from '@nestjs/common';
import {
  Field,
  GraphQLModule,
  ObjectType,
  Query,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { join } from 'path';
import request from 'supertest';
import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';
import * as catsModuleExports from '../graphql/cats/cats.module.js';
import { CatsModule } from '../graphql/cats/cats.module.js';

@ObjectType()
class Thing {
  @Field()
  name: string;
}

@Resolver(() => Thing)
class ThingResolver {
  @Query(() => Thing)
  thing(): Thing {
    return { name: 'x' };
  }
}

const schemaFirst = {
  imports: [
    CatsModule,
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      typePaths: [
        join(import.meta.dirname, '..', 'graphql', 'cats', '*.graphql'),
      ],
    }),
  ],
  providers: [],
  query: '{ getCats { id } }',
};

const codeFirst = {
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
    }),
  ],
  providers: [ThingResolver],
  query: '{ thing { name } }',
};

// A module namespace object ("import * as x") has no prototype, so no
// constructor to read metadata from
describe.each([
  ['schema first', schemaFirst],
  ['code first', codeFirst],
])('A provider whose value has no prototype (%s)', (_, setup) => {
  let app: INestApplication;

  afterEach(async () => {
    await app?.close();
  });

  it.each([
    ['a module namespace object', catsModuleExports],
    ['an object created with "Object.create(null)"', Object.create(null)],
  ])('should start when the value is %s', async (_, value) => {
    @Module({
      imports: setup.imports,
      providers: [...setup.providers, { provide: 'VALUE', useValue: value }],
    })
    class AppModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    const { body } = await request(app.getHttpServer())
      .post('/graphql')
      .send({ query: setup.query });
    expect(body.errors).toBeUndefined();
  });
});
