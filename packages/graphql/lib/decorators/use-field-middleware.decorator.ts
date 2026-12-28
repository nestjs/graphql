import { FIELD_MIDDLEWARE_METADATA } from '../graphql.constants.js';
import { FieldMiddleware } from '../interfaces/field-middleware.interface.js';

/**
 * Applies field middleware to a field (`@Field()`) or a field resolver
 * (`@ResolveField()`). It can be placed above or below either decorator, and
 * composes well with `applyDecorators()`.
 *
 * Middleware runs in this order:
 * 1. global middleware (`buildSchemaOptions.fieldMiddleware`),
 * 2. middleware passed through the `middleware` option of `@Field()` or `@ResolveField()`,
 * 3. middleware applied with `@UseFieldMiddleware()`, in the order given.
 *
 * When the decorator is stacked, the middleware of the lowest one runs first
 * (as with `@UseGuards()`). A subclass that decorates an inherited member
 * extends the inherited list, and so does a type that declares a field of an
 * interface it implements again. For field resolvers, field middleware runs before
 * the enhancers enabled through `fieldResolverEnhancers` (guards, interceptors, filters).
 *
 * @param middleware one or more field middleware functions
 *
 * @see [Field middleware](https://docs.nestjs.com/graphql/field-middleware)
 *
 * @publicApi
 */
export function UseFieldMiddleware(
  ...middleware: FieldMiddleware[]
): PropertyDecorator & MethodDecorator {
  return (target: object, propertyKey: string | symbol) => {
    // Only the list of this very class is stored. The inherited one is added
    // when the list is read (see "getUseFieldMiddleware()"), as a parent class
    // may still receive middleware after its subclasses are decorated.
    const existing: FieldMiddleware[] =
      Reflect.getOwnMetadata(FIELD_MIDDLEWARE_METADATA, target, propertyKey) ??
      [];
    Reflect.defineMetadata(
      FIELD_MIDDLEWARE_METADATA,
      [...existing, ...middleware],
      target,
      propertyKey,
    );
  };
}

/**
 * Returns the middleware applied with `@UseFieldMiddleware()` to the given
 * member: the middleware of the parent classes first, then the class's own.
 *
 * The lists are combined on every call, rather than once when a subclass is
 * decorated, because the list of a parent class can change afterwards: a mapped
 * type (`PickType()`, etc.) receives the middleware of a field declared by the
 * CLI plugin only when the plugin metadata is loaded.
 */
export function getUseFieldMiddleware(
  target: object | undefined,
  propertyKey: string | symbol,
): FieldMiddleware[] {
  const middleware: FieldMiddleware[] = [];
  for (
    let current = target;
    current;
    current = Object.getPrototypeOf(current)
  ) {
    const own: FieldMiddleware[] | undefined = Reflect.getOwnMetadata(
      FIELD_MIDDLEWARE_METADATA,
      current,
      propertyKey,
    );
    if (own) {
      middleware.unshift(...own);
    }
  }
  return middleware;
}

/**
 * Returns `true` if `@UseFieldMiddleware()` was applied to the given member
 * on this very prototype, rather than inherited from a parent class.
 */
export function hasOwnUseFieldMiddleware(
  target: object | undefined,
  propertyKey: string | symbol,
): boolean {
  return (
    !!target &&
    Reflect.hasOwnMetadata(FIELD_MIDDLEWARE_METADATA, target, propertyKey)
  );
}
