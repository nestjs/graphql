import { Type } from '@nestjs/common';
import { isFunction } from '@nestjs/common/utils/shared.utils.js';
import {
  applyIsOptionalDecorator,
  applyValidateIfDefinedDecorator,
  inheritPropertyInitializers,
  inheritTransformationMetadata,
  inheritValidationMetadata,
} from '@nestjs/mapped-types';
import { Field } from '../decorators/index.js';
import { ClassDecoratorFactory } from '../interfaces/class-decorator-factory.interface.js';
import { MetadataLoader } from '../plugin/metadata-loader.js';
import {
  MAPPED_TYPE_METADATA,
  METADATA_FACTORY_NAME,
} from '../plugin/plugin-constants.js';
import { PropertyMetadata } from '../schema-builder/metadata/index.js';
import { getFieldsAndDecoratorForType } from '../schema-builder/utils/get-fields-and-decorator.util.js';
import {
  applyFieldDecorators,
  getSourceFieldOptions,
} from './type-helpers.utils.js';

interface PartialTypeOptions {
  decorator?: ClassDecoratorFactory;
  omitDefaultValues?: boolean;
  skipNullProperties?: boolean;
}

function isPartialTypeOptions(
  optionsOrDecorator: PartialTypeOptions | ClassDecoratorFactory,
): optionsOrDecorator is PartialTypeOptions {
  return (
    optionsOrDecorator &&
    ('decorator' in optionsOrDecorator ||
      'omitDefaultValues' in optionsOrDecorator ||
      'skipNullProperties' in optionsOrDecorator)
  );
}

export function PartialType<T>(
  classRef: Type<T>,
  optionsOrDecorator?: ClassDecoratorFactory | PartialTypeOptions,
): Type<Partial<T>> {
  let decorator: ClassDecoratorFactory | undefined;
  let omitDefaultValues = false;
  let skipNullProperties = true;
  if (isPartialTypeOptions(optionsOrDecorator)) {
    decorator = optionsOrDecorator.decorator;
    omitDefaultValues = optionsOrDecorator.omitDefaultValues;
    skipNullProperties = optionsOrDecorator.skipNullProperties ?? true;
  } else {
    decorator = optionsOrDecorator;
  }
  const { fields, decoratorFactory } = getFieldsAndDecoratorForType(classRef, {
    decorator,
  });

  // Property initializers are default values too (the schema builder reads
  // them off an instance), so the ones of the fields are not inherited when
  // the default values are omitted.
  const fieldNames = new Set<string>();
  const isInheritedPredicate = (propertyKey: string) =>
    !omitDefaultValues || !fieldNames.has(propertyKey);
  abstract class PartialObjectType {
    constructor() {
      inheritPropertyInitializers(this, classRef, isInheritedPredicate);
    }
  }

  const applyPartialDecoratorFn =
    skipNullProperties === false
      ? applyValidateIfDefinedDecorator
      : applyIsOptionalDecorator;

  if (decorator) {
    decorator({ isAbstract: true })(PartialObjectType);
  } else {
    decoratorFactory({ isAbstract: true })(PartialObjectType);
  }

  Reflect.defineMetadata(MAPPED_TYPE_METADATA, true, PartialObjectType);
  inheritValidationMetadata(classRef, PartialObjectType);
  inheritTransformationMetadata(classRef, PartialObjectType);

  function applyFields(fields: PropertyMetadata[]) {
    fields.forEach((item) => {
      fieldNames.add(item.name);
      if (isFunction(item.typeFn)) {
        // Execute type function eagerly to update the type options object (before "clone" operation)
        // when the passed function (e.g., @Field(() => Type)) lazily returns an array.
        item.typeFn();
      }
      Field(item.typeFn, {
        ...getSourceFieldOptions(item, classRef),
        nullable:
          item.options.nullable === 'items' ||
          item.options.nullable === 'itemsAndList'
            ? 'itemsAndList'
            : true,
        defaultValue: omitDefaultValues ? undefined : item.options.defaultValue,
      })(PartialObjectType.prototype, item.name);
      applyPartialDecoratorFn(PartialObjectType, item.name);
      applyFieldDecorators(PartialObjectType, item, classRef);
    });
  }
  applyFields(fields);

  // Register a refresh hook to update the fields when the serialized metadata
  // is loaded from file.
  MetadataLoader.addRefreshHook(() => {
    const { fields } = getFieldsAndDecoratorForType(classRef, {
      overrideFields: true,
      decorator,
    });
    applyFields(fields);
  });

  if (PartialObjectType[METADATA_FACTORY_NAME]) {
    const pluginFields = Object.keys(
      PartialObjectType[METADATA_FACTORY_NAME](),
    );
    pluginFields.forEach((key) => {
      fieldNames.add(key);
      applyPartialDecoratorFn(PartialObjectType, key);
    });
  }

  Object.defineProperty(PartialObjectType, 'name', {
    value: `Partial${classRef.name}`,
  });
  return PartialObjectType as Type<Partial<T>>;
}
