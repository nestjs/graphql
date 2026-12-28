import { Type } from '@nestjs/common';
import { getUseFieldMiddleware } from '../../decorators/use-field-middleware.decorator.js';
import { FieldMiddleware } from '../../interfaces/field-middleware.interface.js';
import { PropertyMetadata } from '../metadata/index.js';
import { ObjectTypeMetadata } from '../metadata/object-type.metadata.js';
import { TypeMetadataStorage } from '../storages/type-metadata.storage.js';
import { getInterfacesArray } from './get-interfaces-array.util.js';

export interface TypeFieldMiddleware {
  /** Passed through the `middleware` option of `@Field()`. */
  option: FieldMiddleware[];
  /** Applied with `@UseFieldMiddleware()`. */
  decorator: FieldMiddleware[];
}

/**
 * Returns the middleware of a field of the `host` type (no global middleware).
 *
 * A type that declares an inherited field again extends its middleware, rather
 * than replacing it: the CLI plugin declares every property of a class, so a
 * class that only lists a property to satisfy `implements` would otherwise
 * remove the middleware of the interface. The lists of the classes that `host`
 * inherits the field from (or through) come first, and a middleware listed by
 * several of them runs once.
 */
export function getTypeFieldMiddleware(
  field: PropertyMetadata,
  host: Function,
): TypeFieldMiddleware {
  const ownOption = field.middleware ?? [];
  // The list of a subclass extends the list of the class it inherits the
  // member from (see `@UseFieldMiddleware()`).
  const ownDecorator = getUseFieldMiddleware(host.prototype, field.name);
  if (!field.target) {
    return { option: ownOption, decorator: ownDecorator };
  }

  const inherited = getInheritedDeclarations(field, host);
  const declaringTypes = new Set([
    field.target,
    ...inherited.map(({ target }) => target),
  ]);
  // So do the lists of the classes that `host` inherits the field through
  // without extending them: the interfaces that declare the field, and the
  // interfaces that `host` implements and that inherit the field from them.
  const targets = [field.target, ...getSupertypes(host)].filter(
    (target) =>
      host !== target &&
      !(host.prototype instanceof target) &&
      getSupertypes(target).some((type) => declaringTypes.has(type)),
  );
  if (inherited.length === 0 && targets.length === 0) {
    return { option: ownOption, decorator: ownDecorator };
  }

  // A supertype may declare the field with a property of another name
  const otherNames = new Set(inherited.map(({ name }) => name));
  otherNames.delete(field.name);

  const option = new Set([
    ...inherited.flatMap(({ middleware }) => middleware ?? []),
    ...ownOption,
  ]);
  const decorator = new Set([
    ...targets.flatMap(({ prototype }) =>
      [...otherNames, field.name].flatMap((name) =>
        getUseFieldMiddleware(prototype, name),
      ),
    ),
    ...[...otherNames].flatMap((name) =>
      getUseFieldMiddleware(host.prototype, name),
    ),
    ...ownDecorator,
  ]);
  return {
    option: [...option],
    decorator: [...decorator].filter((middleware) => !option.has(middleware)),
  };
}

/**
 * Returns the extensions of a field of the `host` type. As with middleware
 * (which often reads them, e.g. to check a role), a type that declares an
 * inherited field again keeps the extensions of the supertypes. A key that the
 * closer declaration sets again overrides the inherited value.
 */
export function getTypeFieldExtensions(
  field: PropertyMetadata,
  host: Function,
): Record<string, unknown> {
  return Object.assign(
    {},
    ...getInheritedDeclarations(field, host).map(
      ({ extensions }) => extensions,
    ),
    field.extensions,
  );
}

/**
 * Returns the classes that a type inherits its members from, followed by the
 * type itself: the classes it extends and the interfaces that it (or one of
 * them) implements. A class comes after the ones it inherits from.
 */
export function getSupertypes(
  target: Function,
  visited = new Set<Function>(),
): Function[] {
  if (!target?.prototype || visited.has(target)) {
    return [];
  }
  visited.add(target);
  const metadata =
    TypeMetadataStorage.getObjectTypeMetadataByTarget(
      target as Type<unknown>,
    ) ?? TypeMetadataStorage.getInterfaceMetadataByTarget(target);
  return [Object.getPrototypeOf(target), ...getInterfaces(metadata)]
    .flatMap((supertype) => getSupertypes(supertype, visited))
    .concat(target);
}

/**
 * Returns the other declarations of a field of the `host` type: those of the
 * same property, or of a property with the same schema name, on the types that
 * `host` inherits from. The closest one comes last.
 */
function getInheritedDeclarations(
  field: PropertyMetadata,
  host: Function,
): PropertyMetadata[] {
  return getSupertypes(host)
    .filter((target) => target !== host)
    .flatMap((target) => TypeMetadataStorage.getDeclaredFields(target))
    .filter(
      ({ name, schemaName, target }) =>
        (name === field.name || schemaName === field.schemaName) &&
        !(name === field.name && target === field.target),
    );
}

function getInterfaces(metadata?: Pick<ObjectTypeMetadata, 'interfaces'>) {
  try {
    return getInterfacesArray(metadata?.interfaces);
  } catch {
    // The mapped type helpers (e.g. `PickType()`) run while classes are being
    // defined, when an interface referenced by the `implements` option may not
    // be defined yet. Its middleware and extensions are then not copied by the
    // helper.
    return [];
  }
}
