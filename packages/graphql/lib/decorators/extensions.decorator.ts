import { LazyMetadataStorage } from '../schema-builder/storages/lazy-metadata.storage.js';
import { TypeMetadataStorage } from '../schema-builder/storages/type-metadata.storage.js';

/**
 * Adds arbitrary data accessible through the "extensions" property to specified field, type, or handler.
 *
 * An object or an interface type that declares an inherited field again keeps the extensions of the
 * inherited field, and overrides the keys that it sets itself.
 *
 * @publicApi
 */
export function Extensions(
  value: Record<string, unknown>,
): MethodDecorator & ClassDecorator & PropertyDecorator {
  return (target: Function | object, propertyKey?: string | symbol) => {
    LazyMetadataStorage.store(() => {
      if (propertyKey) {
        TypeMetadataStorage.addExtensionsPropertyMetadata({
          target: target.constructor,
          fieldName: propertyKey as string,
          value,
        });
      } else {
        TypeMetadataStorage.addExtensionsMetadata({
          target: target as Function,
          value,
        });
      }
    });
  };
}
