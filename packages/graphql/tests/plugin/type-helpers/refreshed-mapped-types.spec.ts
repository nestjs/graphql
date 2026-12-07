import { Test } from '@nestjs/testing';
import {
  getNamedType,
  GraphQLInputObjectType,
  GraphQLNonNull,
  GraphQLSchema,
} from 'graphql';
import {
  Args,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  InputType,
  Query,
  registerEnumType,
  Resolver,
  TypeMetadataStorage,
} from '../../../lib/index.js';
import { MetadataLoader } from '../../../lib/plugin/metadata-loader.js';
import { LazyMetadataStorage } from '../../../lib/schema-builder/storages/lazy-metadata.storage.js';
import { getFieldsAndDecoratorForType } from '../../../lib/schema-builder/utils/get-fields-and-decorator.util.js';
import {
  IntersectionType,
  OmitType,
  PartialType,
  PickType,
} from '../../../lib/type-helpers/index.js';
import {
  StrictTicketInput,
  TicketInput,
  TicketStatus,
  TicketStatusInput,
} from './fixtures/ticket-input.fixture.js';

// The serialized plugin metadata (e.g. "metadata.ts" of an SWC build) is only
// loaded after the mapped types were declared. A field they registered before
// (here "status", a nullable string in "TicketInput") must be replaced by the
// declaration the loaded metadata narrows it to.

const SERIALIZED_METADATA = {
  '@nestjs/graphql': {
    models: [
      [
        import('./fixtures/ticket-input.fixture.js'),
        {
          TicketInput: {},
          StrictTicketInput: { status: { type: () => TicketStatus } },
          TicketStatusInput: { status: { type: () => String } },
        },
      ],
    ],
  },
};

registerEnumType(TicketStatus, { name: 'TicketStatus' });

@InputType()
class PickTicketInput extends PickType(StrictTicketInput, ['status']) {}

@InputType()
class OmitTicketInput extends OmitType(StrictTicketInput, ['title']) {}

@InputType()
class PartialTicketInput extends PartialType(StrictTicketInput) {}

@InputType()
class IntersectionTicketInput extends IntersectionType(
  TicketInput,
  TicketStatusInput,
) {}

// Both classes declare "status" with a different type: the first one wins
@InputType()
class StrictIntersectionTicketInput extends IntersectionType(
  StrictTicketInput,
  TicketStatusInput,
) {}

@InputType()
class PartialPickTicketInput extends PartialType(
  PickType(StrictTicketInput, ['status']),
) {}

const getStatusField = (classRef: Function) => {
  const { fields } = getFieldsAndDecoratorForType(
    Object.getPrototypeOf(classRef),
  );
  return fields.find((field) => field.name === 'status');
};

describe('Mapped types refreshed with serialized metadata', () => {
  let statusBeforeLoad: ReturnType<typeof getStatusField>;

  beforeAll(async () => {
    statusBeforeLoad = { ...getStatusField(StrictIntersectionTicketInput) };
    await new MetadataLoader().load(SERIALIZED_METADATA);
  });

  afterAll(() => {
    TypeMetadataStorage.clear();
  });

  it('should serve the field registered at import time before the metadata is loaded', () => {
    expect(statusBeforeLoad.typeFn()).toBe(String);
    expect(statusBeforeLoad.options.nullable).toEqual(true);
  });

  it('should replace the type and nullability of a field in PickType', () => {
    const status = getStatusField(PickTicketInput);
    expect(status.typeFn()).toBe(TicketStatus);
    expect(status.options.nullable).toBeUndefined();
  });

  it('should replace the type and nullability of a field in OmitType', () => {
    const status = getStatusField(OmitTicketInput);
    expect(status.typeFn()).toBe(TicketStatus);
    expect(status.options.nullable).toBeUndefined();
  });

  it('should replace the type of a field in PartialType', () => {
    const status = getStatusField(PartialTicketInput);
    expect(status.typeFn()).toBe(TicketStatus);
    expect(status.options.nullable).toEqual(true);
  });

  it('should replace the nullability of a shared field in IntersectionType', () => {
    const status = getStatusField(IntersectionTicketInput);
    expect(status.typeFn()).toBe(String);
    expect(status.options.nullable).toBeUndefined();
  });

  it('should keep the type of the first class for a shared field in IntersectionType', () => {
    const status = getStatusField(StrictIntersectionTicketInput);
    expect(status.typeFn()).toBe(TicketStatus);
    expect(status.options.nullable).toBeUndefined();
  });

  it('should replace the type of a field in nested mapped types', () => {
    const status = getStatusField(PartialPickTicketInput);
    expect(status.typeFn()).toBe(TicketStatus);
    expect(status.options.nullable).toEqual(true);
  });

  // Each lazy "@Field()" registration is stored twice (per target and in the
  // list of all fields) and each copy runs once. The stale registration can
  // therefore run again after the refreshed one, when only the per-target copies
  // ran so far. Both lists keep the registration order, so the refreshed
  // registration always runs last and must win.
  it('should keep the refreshed field when the lazy registrations run again', () => {
    const mappedClass = Object.getPrototypeOf(PickTicketInput);
    LazyMetadataStorage.load([mappedClass], { skipFieldLazyMetadata: true });
    expect(getStatusField(PickTicketInput).typeFn()).toBe(TicketStatus);

    LazyMetadataStorage.load();
    expect(getStatusField(PickTicketInput).typeFn()).toBe(TicketStatus);
  });

  describe('when building the schema', () => {
    let schema: GraphQLSchema;

    beforeAll(async () => {
      @Resolver()
      class TicketsResolver {
        @Query(() => Boolean)
        tickets(
          @Args('pick') _pick: PickTicketInput,
          @Args('omit') _omit: OmitTicketInput,
          @Args('partial') _partial: PartialTicketInput,
          @Args('intersection') _intersection: StrictIntersectionTicketInput,
          @Args('nested') _nested: PartialPickTicketInput,
        ) {
          return true;
        }
      }

      const moduleRef = await Test.createTestingModule({
        imports: [GraphQLSchemaBuilderModule],
      }).compile();
      schema = await moduleRef
        .get(GraphQLSchemaFactory)
        .create([TicketsResolver]);
    });

    it.each([
      ['PickTicketInput', true],
      ['OmitTicketInput', true],
      ['PartialTicketInput', false],
      ['StrictIntersectionTicketInput', true],
      ['PartialPickTicketInput', false],
    ])('%s should serve the refreshed "status" field', (name, isRequired) => {
      const type = schema.getType(name) as GraphQLInputObjectType;
      const status = type.getFields().status;
      expect(getNamedType(status.type).name).toEqual('TicketStatus');
      expect(status.type instanceof GraphQLNonNull).toBe(isRequired);
    });
  });
});
