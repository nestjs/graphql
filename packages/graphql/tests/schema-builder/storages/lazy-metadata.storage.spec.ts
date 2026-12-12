import { vi } from 'vitest';
import { Field, ObjectType } from '../../../lib/decorators/index.js';
import {
  LazyMetadataStorage,
  LazyMetadataStorageHost,
} from '../../../lib/schema-builder/storages/lazy-metadata.storage.js';
import { TypeMetadataStorage } from '../../../lib/schema-builder/storages/type-metadata.storage.js';

describe('LazyMetadataStorageHost', () => {
  it('should execute { isField: true } callbacks only once when loaded for a target', () => {
    class Target {}
    const storage = new LazyMetadataStorageHost();
    const spy = vi.fn();

    storage.store(Target, spy, { isField: true });
    storage.load([Target]);

    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('should execute { isField: true } callbacks only once across skipFieldLazyMetadata and subsequent load', () => {
    class Target {}
    const storage = new LazyMetadataStorageHost();
    const spy = vi.fn();

    storage.store(Target, spy, { isField: true });
    storage.load([Target], { skipFieldLazyMetadata: true });
    storage.load();

    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('should register a @Field() getter resolver only once when LazyMetadataStorage.load runs', () => {
    @ObjectType()
    class SingleCallGetterModel {
      @Field(() => String)
      get label(): string {
        return 'a';
      }
    }

    LazyMetadataStorage.load([SingleCallGetterModel]);

    const fieldResolvers =
      TypeMetadataStorage.getFieldResolversMetadata().filter(
        (item) =>
          item.target === SingleCallGetterModel && item.methodName === 'label',
      );
    expect(fieldResolvers).toHaveLength(1);
  });

  it('should allow retrying a callback if the first invocation throws', () => {
    class Target {}
    const storage = new LazyMetadataStorageHost();
    let shouldThrow = true;
    const spy = vi.fn(() => {
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('transient error');
      }
    });

    storage.store(Target, spy, { isField: true });

    expect(() => storage.load([Target])).toThrow('transient error');
    expect(spy).toHaveBeenCalledTimes(1);

    storage.load([Target]);
    expect(spy).toHaveBeenCalledTimes(2);

    storage.load([Target]);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
