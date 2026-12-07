import {
  GraphQLArgument,
  GraphQLInputField,
  GraphQLSchema,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
} from 'graphql';
import 'reflect-metadata';
import { CLASS_TYPE_METADATA } from '../../graphql.constants.js';

/**
 * Returns a copy of a default value, so that what one request does to it
 * cannot change it for the next ones. Plain arrays, plain objects, instances
 * of the classes of the schema (e.g., of an `@InputType()` class, they keep
 * their prototype; their constructor is not run) and `Date`s are copied,
 * together with the ones they hold. Other class instances (e.g., the internal
 * value of a custom scalar) and primitives are returned as they are.
 */
export function cloneDefaultValue<T>(value: T): T {
  return cloneValue(value, new Map());
}

function cloneValue<T>(value: T, copies: Map<unknown, unknown>): T {
  if (!isCopiedValue(value)) {
    return value;
  }
  if (copies.has(value)) {
    return copies.get(value) as T;
  }
  if (value instanceof Date) {
    const copy = new Date(value.getTime());
    copies.set(value, copy);
    return copy as T;
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    copies.set(value, copy);
    value.forEach((item) => copy.push(cloneValue(item, copies)));
    return copy as T;
  }
  const copy = Object.create(Object.getPrototypeOf(value));
  copies.set(value, copy);
  for (const key of Object.keys(value)) {
    copy[key] = cloneValue(value[key], copies);
  }
  return copy;
}

/**
 * graphql-js hands the default value of an argument or input field to every
 * operation that omits it by reference, so a resolver that changes such an
 * array or object in place (e.g., `input.tags.push(...)`) would change the
 * default of all later requests. Makes every default of the schema that
 * `cloneDefaultValue()` copies a getter that returns a copy of it.
 */
export function isolateDefaultValues(schema: GraphQLSchema): GraphQLSchema {
  for (const directive of schema.getDirectives()) {
    directive.args.forEach(isolateDefaultValue);
  }
  for (const type of Object.values(schema.getTypeMap())) {
    if (isObjectType(type) || isInterfaceType(type)) {
      for (const field of Object.values(type.getFields())) {
        field.args.forEach(isolateDefaultValue);
      }
    } else if (isInputObjectType(type)) {
      Object.values(type.getFields()).forEach(isolateDefaultValue);
    }
  }
  return schema;
}

function isolateDefaultValue(
  element: (GraphQLArgument | GraphQLInputField) & { default?: unknown },
) {
  let defaultValue = element.defaultValue;
  const copiesDefaultValue = isCopiedValue(defaultValue);
  if (copiesDefaultValue) {
    Object.defineProperty(element, 'defaultValue', {
      configurable: true,
      enumerable: true,
      get: () => cloneDefaultValue(defaultValue),
      set: (value: unknown) => {
        defaultValue = value;
      },
    });
  }
  // graphql 17 keeps the first default an operation reads (from `defaultValue`,
  // or coerced from `default`, where an SDL default is) and hands that same
  // value to every later operation. Keep graphql 17 from storing it, so each
  // operation reads `defaultValue` or coerces `default` again.
  if (copiesDefaultValue || element.default !== undefined) {
    Object.defineProperty(element, '_memoizedCoercedDefaultValue', {
      configurable: true,
      get: () => undefined,
      set: () => {},
    });
  }
}

function isCopiedValue(
  value: unknown,
): value is unknown[] | Record<string, unknown> | Date {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return (
    prototype === Array.prototype ||
    prototype === Object.prototype ||
    prototype === null ||
    prototype === Date.prototype ||
    isGraphQLTypeClass(prototype.constructor)
  );
}

/**
 * Whether the class (or a class it extends) is decorated with `@InputType()`,
 * `@ObjectType()`, `@InterfaceType()` or `@ArgsType()`.
 */
function isGraphQLTypeClass(classRef: unknown): boolean {
  return (
    typeof classRef === 'function' &&
    Reflect.getMetadata(CLASS_TYPE_METADATA, classRef) !== undefined
  );
}
