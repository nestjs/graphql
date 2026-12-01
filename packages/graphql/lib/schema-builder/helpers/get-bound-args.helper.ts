import 'reflect-metadata';
import { GqlParamtype } from '../../enums/gql-paramtype.enum.js';
import { PARAM_ARGS_METADATA } from '../../graphql.constants.js';

/**
 * Collects what the `@Args()` parameters bound to a method declare (e.g., the
 * arguments they add to the schema), given what each class declares on its
 * own, in the order of the parameters.
 *
 * An overriding method starts from the params of the method it overrides (see
 * `getParamArgsMetadata()`): an inherited `@Args()` stays bound, pipes
 * included, to every parameter the override does not decorate again, so what
 * it declares is kept as well. It is not kept when the override binds that
 * parameter to something else, or no longer declares it (its index is past the
 * parameters the override declares, when their types are emitted).
 */
export function getBoundArgs<T extends { index: number }>(
  target: Function,
  methodName: string,
  getOwnArgs: (classRef: Function) => T[],
): T[] {
  let declaringClass = target;
  while (
    declaringClass?.prototype &&
    !Object.prototype.hasOwnProperty.call(declaringClass.prototype, methodName)
  ) {
    declaringClass = Object.getPrototypeOf(declaringClass);
  }
  if (!declaringClass?.prototype) {
    declaringClass = target;
  }
  const params: Record<string, unknown> =
    Reflect.getMetadata(PARAM_ARGS_METADATA, target, methodName) ?? {};
  const paramtypes: unknown[] | undefined = Reflect.getOwnMetadata(
    'design:paramtypes',
    declaringClass.prototype,
    methodName,
  );

  const args = [...getOwnArgs(declaringClass)];
  const indexes = new Set(args.map(({ index }) => index));
  for (
    let classRef = Object.getPrototypeOf(declaringClass);
    classRef?.prototype;
    classRef = Object.getPrototypeOf(classRef)
  ) {
    const inherited = getOwnArgs(classRef).filter(
      ({ index }) =>
        !indexes.has(index) &&
        `${GqlParamtype.ARGS}:${index}` in params &&
        (!paramtypes || index < paramtypes.length),
    );
    inherited.forEach(({ index }) => indexes.add(index));
    args.push(...inherited);
  }
  return args.sort((a, b) => a.index - b.index);
}
