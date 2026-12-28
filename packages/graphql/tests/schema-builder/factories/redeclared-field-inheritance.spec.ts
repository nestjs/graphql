import { Test } from '@nestjs/testing';
import { graphql, GraphQLObjectType, GraphQLSchema } from 'graphql';
import {
  Extensions,
  Field,
  FieldMiddleware,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  InterfaceType,
  IntersectionType,
  ObjectType,
  OmitType,
  PartialType,
  PickType,
  Query,
  Resolver,
  TypeMetadataStorage,
  UseFieldMiddleware,
} from '../../../lib/index.js';
import { METADATA_FACTORY_NAME } from '../../../lib/plugin/plugin-constants.js';

const wrap =
  (name: string): FieldMiddleware =>
  async (_ctx, next) =>
    `${name}(${await next()})`;
const auth = wrap('auth');
const log = wrap('log');

/** Adds the metadata that the CLI plugin generates for the properties. */
const PluginFields =
  (...names: string[]): ClassDecorator =>
  (target) => {
    target[METADATA_FACTORY_NAME] = () =>
      Object.fromEntries(names.map((name) => [name, { type: () => String }]));
  };

@InterfaceType()
abstract class Node {
  @Extensions({ role: 'ADMIN', source: 'node' })
  @Field({ description: 'node', middleware: [auth] })
  option: string;

  @UseFieldMiddleware(auth)
  @Field()
  decorated: string;
}

@InterfaceType()
abstract class Named {
  @Extensions({ named: true })
  @Field({ middleware: [wrap('named')] })
  option: string;
}

@InterfaceType()
abstract class Plain {
  @Field()
  option: string;
}

@ObjectType({ implements: () => [Node] })
class Implementer implements Node {
  @Field({ description: 'own' })
  option: string;

  @Field()
  decorated: string;
}

// The CLI plugin declares the properties that "implements" requires
@PluginFields('option', 'decorated')
@ObjectType({ implements: () => [Node] })
class PluginImplementer implements Node {
  option: string;
  decorated: string;
}

@ObjectType({ implements: () => [Node] })
class OwnMetadata implements Node {
  @Extensions({ source: 'own' })
  @Field({ middleware: [log] })
  option: string;

  @UseFieldMiddleware(log)
  @Field()
  decorated: string;
}

// Repeats the middleware of the interface
@ObjectType({ implements: () => [Node] })
class Repeated implements Node {
  @Field({ middleware: [log, auth] })
  option: string;

  @Field({ middleware: [auth] })
  decorated: string;
}

@ObjectType({ implements: () => [Node] })
class EmptyList implements Node {
  @Field({ middleware: [] })
  option: string;

  @Field({ middleware: [] })
  decorated: string;
}

@ObjectType({ implements: () => [Node, Named] })
class TwoInterfaces implements Node, Named {
  @Field()
  option: string;

  decorated: string;
}

// Declares no field: the last interface does not remove the middleware
@ObjectType({ implements: () => [Node, Plain] })
class LastInterfacePlain implements Node, Plain {
  option: string;
  decorated: string;
}

// Declares the field with a property of another name
@ObjectType({ implements: () => [Node] })
class Renamed {
  @Field({ name: 'option' })
  first: string;

  @Field({ name: 'decorated' })
  second: string;
}

@ObjectType()
class Base {
  @Extensions({ role: 'ADMIN', source: 'base' })
  @Field({ middleware: [auth] })
  option: string;

  @UseFieldMiddleware(auth)
  @Field()
  decorated: string;
}

@ObjectType()
class Subtype extends Base {
  @Field()
  declare option: string;

  @Field()
  declare decorated: string;
}

// Declares no field: the added interface does not remove the middleware
@ObjectType({ implements: () => [Plain] })
class SubtypeWithInterface extends Base implements Plain {}

@PluginFields('option', 'decorated')
@ObjectType()
class PluginSubtype extends Base {
  declare option: string;
  declare decorated: string;
}

@ObjectType()
class SubtypeOfSubtype extends Subtype {
  @Field({ middleware: [log] })
  declare option: string;
}

@ObjectType()
class Picked extends PickType(Implementer, ['option', 'decorated'] as const) {}

@ObjectType()
class PluginPicked extends PickType(PluginImplementer, [
  'option',
  'decorated',
] as const) {}

@ObjectType()
class Omitted extends OmitType(Subtype, [] as const) {}

@ObjectType()
class Partial extends PartialType(OwnMetadata) {}

@ObjectType()
class Other {
  @Field()
  option: string;
}

@ObjectType()
class Intersected extends IntersectionType(Other, Implementer) {}

// A field left out of the mapped type is a new field
@ObjectType()
class Unrelated extends OmitType(Base, ['option'] as const) {
  @Field()
  option: string;
}

const types = {
  Implementer,
  PluginImplementer,
  OwnMetadata,
  Repeated,
  EmptyList,
  TwoInterfaces,
  LastInterfacePlain,
  Renamed,
  Base,
  Subtype,
  SubtypeWithInterface,
  PluginSubtype,
  SubtypeOfSubtype,
  Picked,
  PluginPicked,
  Omitted,
  Partial,
  Intersected,
  Unrelated,
};

@Resolver()
class TypesResolver {}
for (const [name, type] of Object.entries(types)) {
  TypesResolver.prototype[name] = () => null;
  Query(() => type, { name })(
    TypesResolver.prototype,
    name,
    Object.getOwnPropertyDescriptor(TypesResolver.prototype, name),
  );
}

describe('A type that declares an inherited field again', () => {
  let schema: GraphQLSchema;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GraphQLSchemaBuilderModule],
    }).compile();
    schema = await moduleRef.get(GraphQLSchemaFactory).create([TypesResolver]);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  const getField = (typeName: string, fieldName: string) =>
    (schema.getType(typeName) as GraphQLObjectType).getFields()[fieldName];

  it.each([
    ['Implementer', 'auth(value)', 'auth(value)'],
    ['PluginImplementer', 'auth(value)', 'auth(value)'],
    ['OwnMetadata', 'auth(log(value))', 'auth(log(value))'],
    ['Repeated', 'auth(log(value))', 'auth(value)'],
    ['EmptyList', 'auth(value)', 'auth(value)'],
    ['TwoInterfaces', 'auth(named(value))', 'auth(value)'],
    ['LastInterfacePlain', 'auth(value)', 'auth(value)'],
    ['Renamed', 'auth(value)', 'auth(value)'],
    ['Base', 'auth(value)', 'auth(value)'],
    ['Subtype', 'auth(value)', 'auth(value)'],
    ['SubtypeWithInterface', 'auth(value)', 'auth(value)'],
    ['PluginSubtype', 'auth(value)', 'auth(value)'],
    ['SubtypeOfSubtype', 'auth(log(value))', 'auth(value)'],
    ['Picked', 'auth(value)', 'auth(value)'],
    ['PluginPicked', 'auth(value)', 'auth(value)'],
    ['Omitted', 'auth(value)', 'auth(value)'],
    ['Partial', 'auth(log(value))', 'auth(log(value))'],
    ['Intersected', 'auth(value)', 'auth(value)'],
    ['Unrelated', 'value', 'auth(value)'],
  ])(
    'should extend the middleware of the field (%s)',
    async (typeName, option, decorated) => {
      const result = await graphql({
        schema,
        source: `{ ${typeName} { option decorated } }`,
        rootValue: {
          [typeName]: () => ({
            option: 'value',
            decorated: 'value',
            first: 'value',
            second: 'value',
          }),
        },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({ [typeName]: { option, decorated } });
    },
  );

  it.each([
    ['Implementer', { role: 'ADMIN', source: 'node' }],
    ['PluginImplementer', { role: 'ADMIN', source: 'node' }],
    ['OwnMetadata', { role: 'ADMIN', source: 'own' }],
    ['TwoInterfaces', { role: 'ADMIN', source: 'node', named: true }],
    ['Renamed', { role: 'ADMIN', source: 'node' }],
    ['Subtype', { role: 'ADMIN', source: 'base' }],
    ['SubtypeWithInterface', { role: 'ADMIN', source: 'base' }],
    ['PluginSubtype', { role: 'ADMIN', source: 'base' }],
    ['SubtypeOfSubtype', { role: 'ADMIN', source: 'base' }],
    ['Picked', { role: 'ADMIN', source: 'node' }],
    ['PluginPicked', { role: 'ADMIN', source: 'node' }],
    ['Partial', { role: 'ADMIN', source: 'own' }],
    ['Intersected', { role: 'ADMIN', source: 'node' }],
    ['Unrelated', {}],
  ])(
    'should keep the extensions of the field, and override the keys it sets (%s)',
    (typeName, extensions) => {
      const { complexity: _, ...actual } = getField(
        typeName,
        'option',
      ).extensions;
      expect(actual).toEqual(extensions);
    },
  );

  it('should still replace the description', () => {
    expect(getField('Implementer', 'option').description).toBe('own');
    expect(getField('EmptyList', 'option').description).toBeUndefined();
  });

  it('should not change the supertypes', () => {
    expect(getField('Base', 'option').extensions).toMatchObject({
      role: 'ADMIN',
      source: 'base',
    });
    expect(getField('Node', 'option').extensions).toMatchObject({
      role: 'ADMIN',
      source: 'node',
    });
  });
});
