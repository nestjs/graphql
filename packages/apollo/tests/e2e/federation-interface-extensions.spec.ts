import { INestApplication, Module } from '@nestjs/common';
import {
  Args,
  ArgsType,
  Directive,
  Extensions,
  Field,
  GraphQLModule,
  GraphQLSchemaHost,
  ID,
  InterfaceType,
  ObjectType,
  Query,
  ResolveField,
  ResolveReference,
  Resolver,
} from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { GraphQLInterfaceType, GraphQLScalarType } from 'graphql';
import {
  ApolloFederationDriver,
  ApolloFederationDriverConfig,
} from '../../lib/index.js';

const Money = new GraphQLScalarType({
  name: 'Money',
  serialize: (value) => value,
  extensions: { currency: 'EUR' },
});

@ArgsType()
class ExcerptArgs {
  @Field({ nullable: true })
  @Extensions({ role: 'admin' })
  includeDrafts?: boolean;
}

@Extensions({ audited: true })
@Directive('@key(fields: "id")')
@InterfaceType()
abstract class Document {
  @Field(() => ID)
  id: string;

  @Field({ complexity: 500 })
  fullText: string;

  @Field()
  @Extensions({ role: 'editor' })
  author: string;

  @Field(() => Money)
  price: number;
}

@Directive('@key(fields: "id")')
@ObjectType({ implements: () => [Document] })
class Article extends Document {}

@Resolver(() => Document)
class DocumentResolver {
  @Query(() => Document)
  document(): Document {
    return new Article();
  }

  @ResolveField(() => String, { complexity: 50 })
  excerpt(@Args() _args: ExcerptArgs): string {
    return '';
  }

  @ResolveReference()
  resolveReference(): Document {
    return new Article();
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloFederationDriverConfig>({
      driver: ApolloFederationDriver,
      autoSchemaFile: { federation: 2 },
    }),
  ],
  providers: [DocumentResolver],
})
class InterfaceExtensionsFederationModule {}

describe('Federation - extensions of an @InterfaceType() and of a scalar', () => {
  let app: INestApplication;
  let document: GraphQLInterfaceType;
  let money: GraphQLScalarType;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [InterfaceExtensionsFederationModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();

    const { schema } = app.get(GraphQLSchemaHost);
    document = schema.getType('Document') as GraphQLInterfaceType;
    money = schema.getType('Money') as GraphQLScalarType;
  });

  afterAll(async () => {
    await app.close();
  });

  it('should keep the extensions of the interface fields in the federated schema', () => {
    const { fullText, author, excerpt } = document.getFields();

    expect(fullText.extensions).toEqual(
      expect.objectContaining({ complexity: 500 }),
    );
    expect(excerpt.extensions).toEqual(
      expect.objectContaining({ complexity: 50 }),
    );
    expect(author.extensions).toEqual(
      expect.objectContaining({ role: 'editor' }),
    );
  });

  it('should keep the extensions of the arguments of the interface fields', () => {
    const [includeDrafts] = document.getFields().excerpt.args;

    expect(includeDrafts.name).toBe('includeDrafts');
    expect(includeDrafts.extensions).toEqual(
      expect.objectContaining({ role: 'admin' }),
    );
  });

  it('should keep the extensions of the interface type next to its reference resolver', () => {
    expect(document.extensions).toEqual(
      expect.objectContaining({ audited: true }),
    );
    expect(
      document.extensions.apollo?.subgraph?.resolveReference,
    ).toBeInstanceOf(Function);
  });

  it('should keep the extensions of a custom scalar', () => {
    expect(money.extensions).toEqual(
      expect.objectContaining({ currency: 'EUR' }),
    );
  });
});
