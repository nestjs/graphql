import { Test } from '@nestjs/testing';
import {
  graphql,
  GraphQLInterfaceType,
  GraphQLObjectType,
  GraphQLSchema,
} from 'graphql';
import {
  Field,
  FieldMiddleware,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  InterfaceType,
  ObjectType,
  Query,
  Resolver,
  TypeMetadataStorage,
  UseFieldMiddleware,
} from '../../../lib/index.js';

const masked: FieldMiddleware = async (_ctx, next) => `masked(${await next()})`;
const audited: FieldMiddleware = async (_ctx, next) =>
  `audited(${await next()})`;

@ObjectType({ isAbstract: true })
abstract class BaseEntity {
  @Field({ description: 'identifier', middleware: [masked] })
  @UseFieldMiddleware(audited)
  id: string;
}

@InterfaceType()
abstract class Node extends BaseEntity {
  @Field()
  title: string;
}

// Implements the interface without extending its class, and without
// declaring the field the interface inherits from the object type.
@ObjectType({ implements: () => Node })
class Video implements Node {
  id: string;

  @Field()
  title: string;
}

// Declares the inherited field itself, which keeps its middleware.
@ObjectType({ implements: () => Node })
class Clip implements Node {
  @Field()
  title: string;

  @Field({ description: 'clip identifier' })
  id: string;
}

@Resolver()
class VideosResolver {
  @Query(() => Node)
  node(): Node {
    return null;
  }

  @Query(() => Video)
  video(): Video {
    return null;
  }

  @Query(() => Clip)
  clip(): Clip {
    return null;
  }
}

describe('A type implementing an interface whose class extends an object type', () => {
  let schema: GraphQLSchema;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schema = await moduleRef.get(GraphQLSchemaFactory).create([VideosResolver]);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  it('should inherit the fields the interface inherits from the object type', () => {
    const node = schema.getType('Node') as GraphQLInterfaceType;
    const video = schema.getType('Video') as GraphQLObjectType;

    expect(Object.keys(node.getFields())).toEqual(['id', 'title']);
    expect(Object.keys(video.getFields())).toEqual(['id', 'title']);
    expect(video.getFields().id.description).toBe('identifier');
    expect(video.getInterfaces().map(({ name }) => name)).toEqual(['Node']);
  });

  it('should keep the declaration of a type that declares the field itself', () => {
    const clip = schema.getType('Clip') as GraphQLObjectType;

    expect(Object.keys(clip.getFields())).toEqual(['title', 'id']);
    expect(clip.getFields().id.description).toBe('clip identifier');
  });

  it('should run the middleware of the inherited fields', async () => {
    const video = () => Object.assign(new Video(), { id: '1', title: 'title' });
    const clip = () => Object.assign(new Clip(), { id: '2', title: 'title' });
    const result = await graphql({
      schema,
      source: `{
        node { id title }
        video { id title }
        clip { id title }
      }`,
      rootValue: { node: video, video, clip },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      node: { id: 'masked(audited(1))', title: 'title' },
      video: { id: 'masked(audited(1))', title: 'title' },
      clip: { id: 'masked(audited(2))', title: 'title' },
    });
  });
});
