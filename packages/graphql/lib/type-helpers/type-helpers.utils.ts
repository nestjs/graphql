import { Directive, Extensions } from '../decorators/index.js';
import { FIELD_MIDDLEWARE_METADATA } from '../graphql.constants.js';
import { PropertyMetadata } from '../schema-builder/metadata/index.js';
import { getTypeFieldMiddleware } from '../schema-builder/utils/get-type-field-middleware.util.js';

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
  return host ? getTypeFieldMiddleware(item, host) : [];
}

export function applyFieldDecorators(
  targetClass: Function,
  item: PropertyMetadata,
  sourceClass?: Function,
) {
  if (item.extensions && Object.keys(item.extensions).length > 0) {
    Extensions(item.extensions)(targetClass.prototype, item.name);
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
