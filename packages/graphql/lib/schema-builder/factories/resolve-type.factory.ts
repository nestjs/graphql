import { Injectable } from '@nestjs/common';
import { isString } from '@nestjs/common/utils/shared.utils.js';
import { GraphQLTypeResolver } from 'graphql';
import { ResolveTypeFn } from '../../interfaces/index.js';
import { TypeDefinitionsStorage } from '../storages/type-definitions.storage.js';

@Injectable()
export class ResolveTypeFactory {
  constructor(
    private readonly typeDefinitionsStorage: TypeDefinitionsStorage,
  ) {}

  public getResolveTypeFunction<TSource = any, TContext = any>(
    resolveType: ResolveTypeFn<TSource, TContext>,
  ): GraphQLTypeResolver<TSource, TContext> {
    // The types of the schema being generated, which stay readable at run time
    // after the storage is cleared to generate another schema.
    const generatedObjectTypes =
      this.typeDefinitionsStorage.getGeneratedObjectTypes();
    return (...args) => {
      const typeToString = (resolvedType: Function | string) => {
        if (isString(resolvedType)) {
          return resolvedType;
        }
        return generatedObjectTypes.getName(resolvedType);
      };

      const resolvedTypeOrPromise = resolveType(...args);
      return resolvedTypeOrPromise && resolvedTypeOrPromise instanceof Promise
        ? resolvedTypeOrPromise.then(typeToString)
        : typeToString(resolvedTypeOrPromise);
    };
  }
}
