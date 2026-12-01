import { Injectable, Provider, Scope } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Scalar } from '../../lib/decorators/scalar.decorator.js';
import { ScalarsExplorerService } from '../../lib/services/scalars-explorer.service.js';

@Injectable({ scope: Scope.REQUEST })
class AuditLog {
  write() {}
}

@Scalar('Sku')
class SkuScalar {
  parseValue = (value: unknown) => {
    if (typeof value !== 'string') {
      throw new Error('Sku must be a string');
    }
    return value;
  };
}

@Scalar('Quantity', () => Number)
class QuantityScalar {
  private readonly max = 10;

  constructor(private readonly auditLog: AuditLog) {}

  parseValue(value: number) {
    if (value > this.max) {
      this.auditLog.write();
      throw new Error(`Quantity must not exceed ${this.max}`);
    }
    return value;
  }
}

@Scalar('Request')
@Injectable({ scope: Scope.REQUEST })
class RequestScopedScalar {}

@Scalar('Transient')
@Injectable({ scope: Scope.TRANSIENT })
class TransientScalar {}

describe('ScalarsExplorerService', () => {
  const createExplorer = async (providers: Provider[]) => {
    const module = await Test.createTestingModule({ providers }).compile();
    const explorer = new ScalarsExplorerService(
      module.get(ModulesContainer),
      {},
    );
    return { explorer, close: () => module.close() };
  };

  const explore = async (providers: Provider[]) => {
    const { explorer, close } = await createExplorer(providers);
    try {
      return explorer.explore() as Record<string, any>[];
    } finally {
      await close();
    }
  };

  const getScalarsMap = async (providers: Provider[]) => {
    const { explorer, close } = await createExplorer(providers);
    try {
      return explorer.getScalarsMap();
    } finally {
      await close();
    }
  };

  it('should return the static scalars (schema first)', async () => {
    const scalars = await explore([SkuScalar]);

    expect(scalars).toHaveLength(1);
    expect(() => scalars[0].Sku.parseValue({ $ne: null })).toThrow(
      'Sku must be a string',
    );
  });

  it('should return the static scalars (code first)', async () => {
    const scalars = await getScalarsMap([SkuScalar]);

    expect(scalars).toHaveLength(1);
    expect(scalars[0].type).toBe(SkuScalar);
    expect(() => scalars[0].scalar.parseValue({ $ne: null })).toThrow(
      'Sku must be a string',
    );
  });

  it('should return a static scalar created with a factory', async () => {
    const scalars = await explore([
      { provide: SkuScalar, useFactory: () => new SkuScalar() },
    ]);

    expect(scalars).toHaveLength(1);
    expect(scalars[0].Sku.name).toBe('Sku');
  });

  it('should not return a scalar again for an alias of its provider', async () => {
    const providers = [SkuScalar, { provide: 'SKU', useExisting: SkuScalar }];

    expect(await explore(providers)).toHaveLength(1);
    expect(await getScalarsMap(providers)).toHaveLength(1);
  });

  describe.each([
    ['schema first', explore],
    ['code first', getScalarsMap],
  ])('%s', (_, exploreScalars) => {
    it.each<[string, Provider[]]>([
      ['is request-scoped', [RequestScopedScalar]],
      ['is transient', [TransientScalar]],
      ['depends on a request-scoped provider', [QuantityScalar, AuditLog]],
      [
        'is created with a factory that depends on a request-scoped provider',
        [
          {
            provide: QuantityScalar,
            useFactory: (auditLog: AuditLog) => new QuantityScalar(auditLog),
            inject: [AuditLog],
          },
          AuditLog,
        ],
      ],
    ])(
      'should refuse a scalar that %s, which would run unconstructed',
      async (_, providers) => {
        await expect(exploreScalars(providers)).rejects.toThrow(
          'scalar is request or transient-scoped, or depends on a request-scoped provider. Classes annotated with the "@Scalar()" decorator must be static (singleton).',
        );
      },
    );
  });
});
