import { Expose, Transform } from 'class-transformer';
import { IsString, validate } from 'class-validator';
import { Field, InputType, ObjectType } from '../../../lib/decorators/index.js';
import { MetadataLoader } from '../../../lib/plugin/metadata-loader.js';
import { getFieldsAndDecoratorForType } from '../../../lib/schema-builder/utils/get-fields-and-decorator.util.js';
import { PartialType } from '../../../lib/type-helpers/index.js';
import { BaseType } from './fixtures/base-type.fixture.js';
import { SERIALIZED_METADATA } from './fixtures/serialized-metadata.fixture.js';
import { getValidationMetadataByTarget } from './type-helpers.test-utils.js';

@ObjectType()
class CreateUserDto extends BaseType {
  @IsString()
  @Field()
  firstName: string;

  @Field({ nullable: true })
  login: string;

  @Expose()
  @Transform((str) => str + '_transformed')
  @IsString()
  @Field()
  password: string;
}

class UpdateUserDto extends PartialType(CreateUserDto) {}

describe('PartialType', () => {
  const metadataLoader = new MetadataLoader();

  it('should inherit all fields and set "nullable" to true', async () => {
    await metadataLoader.load(SERIALIZED_METADATA);

    const prototype = Object.getPrototypeOf(UpdateUserDto);
    const { fields } = getFieldsAndDecoratorForType(prototype);

    expect(fields.length).toEqual(7);
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'id',
          options: { nullable: true },
        }),
        expect.objectContaining({
          name: 'createdAt',
          options: { nullable: true },
        }),
        expect.objectContaining({
          name: 'updatedAt',
          options: { nullable: true },
        }),
        expect.objectContaining({
          name: 'login',
          options: { nullable: true },
        }),
        expect.objectContaining({
          name: 'password',
          options: { nullable: true },
        }),
        expect.objectContaining({
          name: 'firstName',
          options: { nullable: true },
        }),
        expect.objectContaining({
          name: 'meta',
          options: { nullable: true },
        }),
      ]),
    );
    expect(fields[0].directives.length).toEqual(1);
    expect(fields[0].directives).toContainEqual({
      fieldName: 'id',
      sdl: '@upper',
      target: prototype,
    });
    expect(fields[0].extensions).toEqual({
      extension: true,
    });
  });

  describe('Validation metadata', () => {
    it('should inherit metadata', () => {
      const validationKeys = new Set(
        getValidationMetadataByTarget(UpdateUserDto).map(
          (item) => item.propertyName,
        ),
      );
      expect(Array.from(validationKeys)).toEqual([
        'firstName',
        'password',
        'id',
        'createdAt',
        'updatedAt',
        'login',
        'meta',
      ]);
    });
    it('should apply @IsOptional to properties reflected by the plugin', async () => {
      const updateDto = new UpdateUserDto();
      updateDto.firstName = null;
      const validationErrors = await validate(updateDto);
      expect(validationErrors).toHaveLength(0);
    });
    describe('when object does not fulfil validation rules', () => {
      it('"validate" should return validation errors', async () => {
        const updateDto = new UpdateUserDto();
        updateDto.password = 1234567 as any;

        const validationErrors = await validate(updateDto);

        expect(validationErrors.length).toEqual(1);
        expect(validationErrors[0].constraints).toEqual({
          isString: 'password must be a string',
        });
      });
    });
  });

  describe('omitDefaultValues', () => {
    @ObjectType()
    class CreateFooDto {
      @Field({ defaultValue: 'foo' })
      name: string;
    }

    class UpdateFooDto extends PartialType(CreateFooDto, {
      omitDefaultValues: true,
    }) {}

    it('should skip default values of inherited class', async () => {
      await metadataLoader.load(SERIALIZED_METADATA);

      const prototype = Object.getPrototypeOf(UpdateFooDto);
      const { fields } = getFieldsAndDecoratorForType(prototype);

      expect(fields.length).toEqual(1);
      expect(fields[0].name).toEqual('name');
      expect(fields[0].options.nullable).toEqual(true);
      expect(fields[0].options.defaultValue).toEqual(undefined);
    });
  });

  describe('skipNullProperties', () => {
    it('should apply @IsOptional to properties reflected by the plugin if option `skipNullProperties` is true', async () => {
      class UpdateUserWithNullableDto extends PartialType(CreateUserDto, {
        skipNullProperties: true,
      }) {}
      const updateDto = new UpdateUserWithNullableDto();
      updateDto.firstName = null;
      const validationErrors = await validate(updateDto);
      expect(validationErrors).toHaveLength(0);
    });

    it('should apply @IsOptional to properties reflected by the plugin if option `skipNullProperties` is undefined', async () => {
      class UpdateUserWithoutNullableDto extends PartialType(CreateUserDto, {
        skipNullProperties: undefined,
      }) {}
      const updateDto = new UpdateUserWithoutNullableDto();
      updateDto.firstName = null;
      const validationErrors = await validate(updateDto);
      expect(validationErrors).toHaveLength(0);
    });

    it('should apply @ValidateIf to properties reflected by the plugin if option `skipNullProperties` is false', async () => {
      class UpdateUserWithoutNullableDto extends PartialType(CreateUserDto, {
        skipNullProperties: false,
      }) {}
      const updateDto = new UpdateUserWithoutNullableDto();
      updateDto.firstName = null;
      const validationErrors = await validate(updateDto);
      expect(validationErrors).toHaveLength(1);
      expect(validationErrors[0].constraints).toEqual({
        isString: 'firstName must be a string',
      });
    });
  });

  describe('list nullability', () => {
    @ObjectType()
    class CreateListDto {
      @Field(() => [String])
      plain: string[];

      @Field(() => [String], { nullable: true })
      list: string[];

      @Field(() => [String], { nullable: 'items' })
      items: string[];

      @Field(() => [String], { nullable: 'itemsAndList' })
      itemsAndList: string[];
    }

    class UpdateListDto extends PartialType(CreateListDto) {}

    it('should keep nullable items and make the list itself nullable', () => {
      const prototype = Object.getPrototypeOf(UpdateListDto);
      const { fields } = getFieldsAndDecoratorForType(prototype);
      const nullableOf = (name: string) =>
        fields.find((field) => field.name === name)?.options.nullable;

      expect(nullableOf('plain')).toEqual(true);
      expect(nullableOf('list')).toEqual(true);
      expect(nullableOf('items')).toEqual('itemsAndList');
      expect(nullableOf('itemsAndList')).toEqual('itemsAndList');
    });
  });

  describe('optionsOrDecorator', () => {
    it('should treat an empty options object {} as options and inherit nullable fields with @IsOptional()', async () => {
      await metadataLoader.load(SERIALIZED_METADATA);

      class UpdateEmptyOptionsDto extends PartialType(CreateUserDto, {}) {}

      const prototype = Object.getPrototypeOf(UpdateEmptyOptionsDto);
      const { fields, decoratorFactory } =
        getFieldsAndDecoratorForType(prototype);

      expect(decoratorFactory).toBe(ObjectType);
      expect(fields.length).toEqual(7);
      expect(fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'id',
            options: { nullable: true },
          }),
          expect.objectContaining({
            name: 'createdAt',
            options: { nullable: true },
          }),
          expect.objectContaining({
            name: 'updatedAt',
            options: { nullable: true },
          }),
          expect.objectContaining({
            name: 'login',
            options: { nullable: true },
          }),
          expect.objectContaining({
            name: 'password',
            options: { nullable: true },
          }),
          expect.objectContaining({
            name: 'firstName',
            options: { nullable: true },
          }),
          expect.objectContaining({
            name: 'meta',
            options: { nullable: true },
          }),
        ]),
      );

      const updateDto = new UpdateEmptyOptionsDto();
      updateDto.firstName = null;
      const validationErrors = await validate(updateDto);
      expect(validationErrors).toHaveLength(0);
    });

    it('should preserve default values when an empty options object {} is passed', () => {
      @ObjectType()
      class LocalDefaultDto {
        @Field(() => String, { defaultValue: 'foo' })
        name = 'foo';
      }

      class UpdateLocalDefaultDto extends PartialType(LocalDefaultDto, {}) {}

      const prototype = Object.getPrototypeOf(UpdateLocalDefaultDto);
      const { fields } = getFieldsAndDecoratorForType(prototype);

      expect(fields[0].options.defaultValue).toEqual('foo');
      expect(new UpdateLocalDefaultDto().name).toEqual('foo');
    });

    it('should treat null-prototype objects and { decorator: undefined } as options', async () => {
      await metadataLoader.load(SERIALIZED_METADATA);

      class UpdateNullProtoDto extends PartialType(
        CreateUserDto,
        Object.create(null),
      ) {}
      class UpdateUndefinedDecoratorDto extends PartialType(CreateUserDto, {
        decorator: undefined,
      }) {}

      for (const Dto of [UpdateNullProtoDto, UpdateUndefinedDecoratorDto]) {
        const prototype = Object.getPrototypeOf(Dto);
        const { fields, decoratorFactory } =
          getFieldsAndDecoratorForType(prototype);

        expect(decoratorFactory).toBe(ObjectType);
        expect(fields).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'firstName',
              options: { nullable: true },
            }),
          ]),
        );
      }
    });

    it('should handle decorator function, { decorator: InputType }, undefined, and null', async () => {
      await metadataLoader.load(SERIALIZED_METADATA);

      class UpdateAsInputFnDto extends PartialType(CreateUserDto, InputType) {}
      class UpdateAsInputOptDto extends PartialType(CreateUserDto, {
        decorator: InputType,
      }) {}
      class UpdateUndefinedDto extends PartialType(CreateUserDto, undefined) {}
      class UpdateNullDto extends PartialType(CreateUserDto, null as any) {}

      for (const Dto of [UpdateAsInputFnDto, UpdateAsInputOptDto]) {
        const prototype = Object.getPrototypeOf(Dto);
        const { fields, decoratorFactory } =
          getFieldsAndDecoratorForType(prototype);

        expect(decoratorFactory).toBe(InputType);
        expect(fields).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'firstName',
              options: { nullable: true },
            }),
          ]),
        );
      }

      for (const Dto of [UpdateUndefinedDto, UpdateNullDto]) {
        const prototype = Object.getPrototypeOf(Dto);
        const { fields, decoratorFactory } =
          getFieldsAndDecoratorForType(prototype);

        expect(decoratorFactory).toBe(ObjectType);
        expect(fields).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'firstName',
              options: { nullable: true },
            }),
          ]),
        );
      }
    });
  });
});
