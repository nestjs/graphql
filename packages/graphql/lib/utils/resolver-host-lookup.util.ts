/**
 * Returns a function that finds the type whose resolver of a field is bound
 * to a type: the type itself if it has one or else, among its supertypes
 * that have one, the most specific. Among unrelated supertypes, the parent
 * class wins over interfaces, and the interface listed last wins over the others.
 *
 * The field resolver binder and "TypeMetadataStorage" (which generates a field
 * with the metadata of the field resolver bound to it) share this rule.
 */
export function createResolverHostLookup<T = string>(
  getSupertypes: (type: T) => T[],
  hasResolver: (type: T, fieldName: string) => boolean,
) {
  const ancestorsByType = new Map<T, T[]>();
  const getAncestors = (type: T): T[] => {
    if (!ancestorsByType.has(type)) {
      const ancestors: T[] = [];
      const queue = [type];
      while (queue.length > 0) {
        for (const supertype of getSupertypes(queue.shift())) {
          if (supertype !== type && !ancestors.includes(supertype)) {
            ancestors.push(supertype);
            queue.push(supertype);
          }
        }
      }
      ancestorsByType.set(type, ancestors);
    }
    return ancestorsByType.get(type);
  };

  return (type: T, fieldName: string): T | undefined => {
    if (hasResolver(type, fieldName)) {
      return type;
    }
    const candidates = getAncestors(type).filter((ancestor) =>
      hasResolver(ancestor, fieldName),
    );
    const mostSpecific = candidates.filter(
      (candidate) =>
        !candidates.some((other) => getAncestors(other).includes(candidate)),
    );
    return mostSpecific[mostSpecific.length - 1];
  };
}
