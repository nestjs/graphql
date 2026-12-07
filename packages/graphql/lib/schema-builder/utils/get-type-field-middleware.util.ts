import { Type } from '@nestjs/common';
import { getUseFieldMiddleware } from '../../decorators/use-field-middleware.decorator.js';
import { FieldMiddleware } from '../../interfaces/field-middleware.interface.js';
import { PropertyMetadata } from '../metadata/index.js';
import { ObjectTypeMetadata } from '../metadata/object-type.metadata.js';
import { TypeMetadataStorage } from '../storages/type-metadata.storage.js';
import { getInterfacesArray } from './get-interfaces-array.util.js';

/**
 * Returns the middleware applied with `@UseFieldMiddleware()` to a field of
 * the `host` type: the list of the class that declares the field, extended by
 * the lists of the classes that `host` inherits the field through (the classes
 * it extends and the interfaces it implements), and by `host` itself. A
 * middleware listed by several of these classes runs once.
 */
export function getTypeFieldMiddleware(
  field: PropertyMetadata,
  host: Function,
): FieldMiddleware[] {
  // The list of a subclass extends the list of the class it inherits the
  // member from (see `@UseFieldMiddleware()`).
  const middleware = getUseFieldMiddleware(host.prototype, field.name);
  if (!field.target) {
    return middleware;
  }
  // So do the lists of the classes that `host` inherits the field through
  // without extending them: the interface that declares the field, and the
  // interfaces that `host` implements and that inherit the field from it.
  const targets = [field.target, ...getSupertypes(host)].filter(
    (target) =>
      host !== target &&
      !(host.prototype instanceof target) &&
      getSupertypes(target).includes(field.target),
  );
  if (targets.length === 0) {
    return middleware;
  }
  return [
    ...new Set(
      targets
        .flatMap(({ prototype }) =>
          getUseFieldMiddleware(prototype, field.name),
        )
        .concat(middleware),
    ),
  ];
}

/**
 * Returns the classes that a type inherits its members from, followed by the
 * type itself: the classes it extends and the interfaces that it (or one of
 * them) implements. A class comes after the ones it inherits from.
 */
function getSupertypes(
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

function getInterfaces(metadata?: Pick<ObjectTypeMetadata, 'interfaces'>) {
  try {
    return getInterfacesArray(metadata?.interfaces);
  } catch {
    // The mapped type helpers (e.g. `PickType()`) run while classes are being
    // defined, when an interface referenced by the `implements` option may not
    // be defined yet. Its middleware is then not copied by the helper.
    return [];
  }
}
