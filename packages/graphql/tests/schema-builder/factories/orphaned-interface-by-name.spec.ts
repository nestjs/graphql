import { Test } from '@nestjs/testing';
import { graphql, GraphQLSchema } from 'graphql';
import {
  Field,
  FieldMiddleware,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  ID,
  InterfaceType,
  ObjectType,
  Query,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';

const requireClearance: FieldMiddleware = async () => 'redacted';

@InterfaceType()
abstract class Node {
  @Field(() => ID)
  id: string;
}

@ObjectType({ implements: () => [Node] })
class Document implements Node {
  id: string;

  @Field()
  content: string;
}

@ObjectType({ implements: () => [Node] })
class ClassifiedDocument extends Document {
  @Field({ middleware: [requireClearance] })
  declare content: string;
}

@InterfaceType()
abstract class Attachment {
  @Field(() => ID)
  id: string;
}

@ObjectType({ implements: () => [Attachment] })
class Image implements Attachment {
  id: string;
}

@ObjectType()
class Folder {
  @Field(() => ['Attachment'])
  attachments: Attachment[];
}

@InterfaceType()
abstract class Unreferenced {
  @Field(() => ID)
  id: string;
}

@ObjectType({ implements: () => [Unreferenced] })
class UnreferencedImplementation implements Unreferenced {
  id: string;
}

@Resolver()
class ByClassResolver {
  @Query(() => Document)
  document(): Document {
    return null;
  }

  @Query(() => Node)
  node(): Node {
    return null;
  }
}

@Resolver()
class ByNameResolver {
  @Query(() => Document)
  document(): Document {
    return null;
  }

  @Query(() => 'Node')
  node(): Node {
    return null;
  }

  @Query(() => Folder)
  folder(): Folder {
    return null;
  }
}

describe('Implementations of an interface referenced by name', () => {
  let schemaFactory: GraphQLSchemaFactory;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schemaFactory = moduleRef.get(GraphQLSchemaFactory);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  const getPossibleTypeNames = (schema: GraphQLSchema, name: string) =>
    schema
      .getImplementations(schema.getType(name) as any)
      .objects.map((type) => type.name)
      .sort();

  it.each([
    ['class', ByClassResolver],
    ['name', ByNameResolver],
  ])(
    'should be part of the schema (interface referenced by %s)',
    async (_, resolver) => {
      const schema = await schemaFactory.create([resolver]);

      expect(getPossibleTypeNames(schema, 'Node')).toEqual([
        'ClassifiedDocument',
        'Document',
      ]);

      const result = await graphql({
        schema,
        source: `{
          node {
            __typename
            ... on Document { content }
            ... on ClassifiedDocument { content }
          }
        }`,
        rootValue: {
          node: () =>
            Object.assign(new ClassifiedDocument(), {
              id: '1',
              content: 'secret',
            }),
        },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({
        node: { __typename: 'ClassifiedDocument', content: 'redacted' },
      });
    },
  );

  it('should be part of the schema when a field references the interface by name', async () => {
    const schema = await schemaFactory.create([ByNameResolver]);

    expect(getPossibleTypeNames(schema, 'Attachment')).toEqual(['Image']);
  });

  it('should not add the implementations of an interface that is not referenced', async () => {
    const schema = await schemaFactory.create([ByNameResolver]);

    expect(schema.getType('Unreferenced')).toBeUndefined();
    expect(schema.getType('UnreferencedImplementation')).toBeUndefined();
  });
});
