import { Injectable } from '@nestjs/common';
import { isFunction, isString } from '@nestjs/common/utils/shared.utils.js';
import { GqlTypeReference } from '../../interfaces/index.js';

const BANNED_TYPES: Function[] = [String, Date, Number, Boolean];

@Injectable()
export class OrphanedReferenceRegistry {
  private readonly registry = new Set<Function | string>();

  addToRegistryIfOrphaned(typeRef: GqlTypeReference) {
    if (isString(typeRef)) {
      // A type referenced by its name, for example `@Query(() => 'Node')`
      this.registry.add(typeRef);
      return;
    }
    if (!isFunction(typeRef)) {
      return;
    }
    if (BANNED_TYPES.includes(typeRef as Function)) {
      return;
    }
    this.registry.add(typeRef as Function);
  }

  getAll(): (Function | string)[] {
    return [...this.registry.values()];
  }

  /**
   * Clear all registered references.
   * Used when generating multiple schemas with different module configurations.
   */
  clear() {
    this.registry.clear();
  }
}
