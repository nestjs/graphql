import { Test } from '@nestjs/testing';
import {
  graphql,
  GraphQLInterfaceType,
  GraphQLObjectType,
  GraphQLSchema,
} from 'graphql';
import {
  Extensions,
  Field,
  FieldMiddleware,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  InterfaceType,
  ObjectType,
  Query,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';

const adminOnly: FieldMiddleware = async (_ctx, next) =>
  `adminOnly(${await next()})`;

@InterfaceType()
abstract class Owned {
  @Field({ nullable: true })
  ownerEmail?: string;
}

@ObjectType({ isAbstract: true, implements: () => Owned })
abstract class OwnedRecord implements Owned {
  @Extensions({ role: 'ADMIN' })
  @Field({ nullable: true, description: 'record', middleware: [adminOnly] })
  ownerEmail?: string;

  @Field({ nullable: true, middleware: [adminOnly] })
  ownerPhone?: string;
}

// Lists `Owned` again, although `OwnedRecord` already implements it.
@InterfaceType({ implements: () => Owned })
abstract class Content extends OwnedRecord {
  @Field()
  title: string;
}

@ObjectType({ implements: () => Content })
class Article extends Content {}

@ObjectType()
class Invoice extends OwnedRecord {
  @Field()
  number: string;
}

@Resolver()
class RecordsResolver {
  @Query(() => Article)
  article(): Article {
    return null;
  }

  @Query(() => Content)
  content(): Content {
    return null;
  }

  @Query(() => Invoice)
  invoice(): Invoice {
    return null;
  }
}

describe('An interface whose class extends an object type', () => {
  let schema: GraphQLSchema;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schema = await moduleRef
      .get(GraphQLSchemaFactory)
      .create([RecordsResolver]);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  it('should inherit the fields and the interfaces of the object type', () => {
    const content = schema.getType('Content') as GraphQLInterfaceType;
    const article = schema.getType('Article') as GraphQLObjectType;

    for (const type of [content, article]) {
      const fields = type.getFields();
      expect(Object.keys(fields)).toEqual([
        'ownerEmail',
        'ownerPhone',
        'title',
      ]);
      expect(fields.ownerEmail.description).toBe('record');
      expect(fields.ownerEmail.extensions).toMatchObject({ role: 'ADMIN' });
    }
    expect(content.getInterfaces().map(({ name }) => name)).toEqual(['Owned']);
  });

  it('should run the middleware of the fields declared by the object type', async () => {
    const record = () =>
      Object.assign(new Article(), {
        ownerEmail: 'email',
        ownerPhone: 'phone',
        title: 'title',
        number: 'number',
      });
    const result = await graphql({
      schema,
      source: `{
        article { ownerEmail ownerPhone title }
        content { ownerEmail ownerPhone }
        invoice { ownerEmail ownerPhone }
      }`,
      rootValue: { article: record, content: record, invoice: record },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      article: {
        ownerEmail: 'adminOnly(email)',
        ownerPhone: 'adminOnly(phone)',
        title: 'title',
      },
      content: {
        ownerEmail: 'adminOnly(email)',
        ownerPhone: 'adminOnly(phone)',
      },
      invoice: {
        ownerEmail: 'adminOnly(email)',
        ownerPhone: 'adminOnly(phone)',
      },
    });
  });
});
