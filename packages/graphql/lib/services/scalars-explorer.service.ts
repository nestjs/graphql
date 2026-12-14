import { Inject, Injectable } from '@nestjs/common';
import { isFunction } from '@nestjs/common/utils/shared.utils.js';
import { ModulesContainer } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper.js';
import {
  GRAPHQL_MODULE_OPTIONS,
  SCALAR_NAME_METADATA,
  SCALAR_TYPE_METADATA,
} from '../graphql.constants.js';
import { ScalarsTypeMap } from '../interfaces/index.js';
import { GqlModuleOptions } from '../interfaces/gql-module-options.interface.js';
import { createScalarType } from '../utils/scalar-types.utils.js';
import { BaseExplorerService } from './base-explorer.service.js';

@Injectable()
export class ScalarsExplorerService extends BaseExplorerService {
  constructor(
    private readonly modulesContainer: ModulesContainer,
    @Inject(GRAPHQL_MODULE_OPTIONS)
    private readonly gqlOptions: GqlModuleOptions,
  ) {
    super();
  }

  explore() {
    const modules = this.getModules(
      this.modulesContainer,
      this.gqlOptions.include || [],
    );
    return this.flatMap<unknown>(modules, (instance) =>
      this.filterSchemaFirstScalar(instance),
    );
  }

  filterSchemaFirstScalar<T extends Record<string, Function | string> = any>(
    wrapper: InstanceWrapper<T>,
  ) {
    // An alias ("useExisting") exposes the instance of the provider it points
    // to, which is listed on its own
    if (wrapper.isAlias) {
      return undefined;
    }
    this.assertScalarIsStatic(wrapper);
    const { instance } = wrapper;
    // A value without a prototype (a module namespace object) has no class
    if (!instance || !isFunction(instance.constructor)) {
      return undefined;
    }
    const scalarName: string = Reflect.getMetadata(
      SCALAR_NAME_METADATA,
      instance.constructor,
    );
    if (!scalarName) {
      return;
    }
    return {
      [scalarName]: createScalarType(scalarName, instance),
    };
  }

  getScalarsMap(): ScalarsTypeMap[] {
    const modules = this.getModules(
      this.modulesContainer,
      this.gqlOptions.include || [],
    );
    return this.flatMap<ScalarsTypeMap>(modules, (instance) =>
      this.filterCodeFirstScalar(instance),
    );
  }

  filterCodeFirstScalar<T extends Record<string, Function | string> = any>(
    wrapper: InstanceWrapper<T>,
  ) {
    // An alias ("useExisting") exposes the instance of the provider it points
    // to, which is listed on its own
    if (wrapper.isAlias) {
      return undefined;
    }
    this.assertScalarIsStatic(wrapper);
    const { instance } = wrapper;
    // A value without a prototype (a module namespace object) has no class
    if (!instance || !isFunction(instance.constructor)) {
      return undefined;
    }
    const scalarNameMetadata = Reflect.getMetadata(
      SCALAR_NAME_METADATA,
      instance.constructor,
    );
    const scalarTypeMetadata = Reflect.getMetadata(
      SCALAR_TYPE_METADATA,
      instance.constructor,
    );
    if (!scalarNameMetadata) {
      return;
    }
    const typeRef =
      (isFunction(scalarTypeMetadata) && scalarTypeMetadata()) ||
      instance.constructor;

    return {
      type: typeRef,
      scalar: createScalarType(scalarNameMetadata, instance),
    };
  }

  /**
   * Scalars are handed to the schema once: the instance of a scalar that is
   * not static is a placeholder whose constructor never ran (or is missing,
   * when the scalar class is provided with "useFactory"), so the schema would
   * be left with parsers that validate nothing.
   */
  private assertScalarIsStatic(wrapper: InstanceWrapper) {
    const { instance, token } = wrapper;
    const scalarClass = instance ? instance.constructor : token;
    if (
      !isFunction(scalarClass) ||
      !Reflect.getMetadata(SCALAR_NAME_METADATA, scalarClass) ||
      (wrapper.isDependencyTreeStatic() && !wrapper.isTransient)
    ) {
      return;
    }
    throw new Error(
      `"${scalarClass.name}" scalar is request or transient-scoped, or depends on a request-scoped provider. Classes annotated with the "@Scalar()" decorator must be static (singleton).`,
    );
  }
}
