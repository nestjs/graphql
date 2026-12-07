import { GraphQLNamedType } from 'graphql';

const targetsByType = new WeakMap<GraphQLNamedType, Function>();

/**
 * Records the class that a type of a code-first schema was generated from.
 * A name does not identify a class: several classes (e.g., of different
 * endpoints, see "registerIn") can declare a type of the same name.
 */
export function setTypeTarget(type: GraphQLNamedType, target: Function) {
  targetsByType.set(type, target);
}

/**
 * Returns the class that a type of a code-first schema was generated from.
 */
export function getTypeTarget(
  type: GraphQLNamedType | undefined,
): Function | undefined {
  return type && targetsByType.get(type);
}
