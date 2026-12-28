import { Directive, Extensions, FieldOptions } from '../decorators/index.js';
import { FIELD_MIDDLEWARE_METADATA } from '../graphql.constants.js';
import { PropertyMetadata } from '../schema-builder/metadata/index.js';
import {
  getTypeFieldExtensions,
  getTypeFieldMiddleware,
} from '../schema-builder/utils/type-field-inheritance.util.js';

/**
 * Returns the middleware applied with `@UseFieldMiddleware()` to the field as
 * seen from the class a mapped type is built from. That class may decorate a
 * member it inherits without redeclaring `@Field()`, or inherit the member
 * through an interface that decorates it, so the lists of these classes are
 * consulted, not only the one of the declaring class.
 */
export function getSourceFieldMiddleware(
  item: PropertyMetadata,
  sourceClass: Function | undefined = item.target,
) {
  const host = sourceClass ?? item.target;
  return host ? getTypeFieldMiddleware(item, host).decorator : [];
}

/**
 * Returns a copy of the options of the field as seen from the class a mapped
 * type is built from. If that class declares an inherited field again, the
 * middleware passed through the options of the supertypes is included.
 */
export function getSourceFieldOptions(
  item: PropertyMetadata,
  sourceClass: Function,
): FieldOptions {
  const { option } = getTypeFieldMiddleware(item, sourceClass);
  return {
    ...item.options,
    ...(option.length > 0 && { middleware: option }),
  };
}

export function applyFieldDecorators(
  targetClass: Function,
  item: PropertyMetadata,
  sourceClass?: Function,
) {
  const extensions = sourceClass
    ? getTypeFieldExtensions(item, sourceClass)
    : item.extensions;
  if (extensions && Object.keys(extensions).length > 0) {
    Extensions(extensions)(targetClass.prototype, item.name);
  }
  const middleware = getSourceFieldMiddleware(item, sourceClass);
  if (middleware.length > 0) {
    // Replace rather than extend, so that re-applying the fields (e.g., from a
    // metadata refresh hook) does not register the same middleware twice.
    Reflect.defineMetadata(
      FIELD_MIDDLEWARE_METADATA,
      middleware,
      targetClass.prototype,
      item.name,
    );
  }
  if (item.directives?.length) {
    item.directives.forEach((directive) => {
      Directive(directive.sdl)(targetClass.prototype, item.name);
    });
  }
}
