/**
 * Joins the "typeDefs" option into one document source.
 *
 * Interpolating an array into a template (e.g., "gql`${typeDefs}`") joins it
 * with commas, and a comma does not end a "#" comment: the first line of an
 * element that follows one ending in a comment would be silently dropped.
 */
export function joinTypeDefs(typeDefs: string | string[]): string {
  return [typeDefs].flat().join('\n');
}
