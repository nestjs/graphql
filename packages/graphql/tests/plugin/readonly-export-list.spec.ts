import { join } from 'path';
import * as ts from 'typescript';
import { MetadataLoader } from '../../lib/plugin/metadata-loader.js';
import { METADATA_FACTORY_NAME } from '../../lib/plugin/plugin-constants.js';
import { ReadonlyVisitor } from '../../lib/plugin/visitors/readonly.visitor.js';

// Fixture layout:
//   src/default.model.ts  exports a class with `export default class`
//   src/member.model.ts   exports one class with the `export` modifier, and the
//                         others through `export { ... }` (one of them under
//                         another name) and `export default`, next to a class
//                         that is not exported at all
const projectDir = join(
  import.meta.dirname,
  'fixtures',
  'readonly-export-list',
);

function collectModelKeys(fileName: string): string[] {
  const { options, fileNames } = ts.getParsedCommandLineOfConfigFile(
    join(projectDir, 'tsconfig.json'),
    undefined,
    ts.sys as unknown as ts.ParseConfigFileHost,
  )!;
  const program = ts.createProgram(fileNames, options);
  const visitor = new ReadonlyVisitor({
    pathToSource: join(projectDir, 'src'),
  });
  visitor.visit(
    program,
    program.getSourceFiles().find((file) => file.fileName.endsWith(fileName))!,
  );
  return visitor.collect().models.flatMap(([, models]) => Object.keys(models));
}

function load(moduleExports: Record<string, unknown>, keys: string[]) {
  return new MetadataLoader().load({
    '@nestjs/graphql': {
      models: [
        [
          Promise.resolve(moduleExports),
          Object.fromEntries(keys.map((key) => [key, { name: {} }])),
        ],
      ],
    },
  });
}

describe('Metadata of classes exported without the "export" modifier', () => {
  it('should collect every exported class under the name it is exported by', () => {
    expect(collectModelKeys('member.model.ts')).toEqual([
      'Inline',
      'Listed',
      'Public',
      'Default',
    ]);
  });

  it('should load the metadata of every exported class', async () => {
    class Inline {}
    class Listed {}
    class Renamed {}
    class Default {}

    await load(
      { Inline, Listed, Public: Renamed, default: Default },
      collectModelKeys('member.model.ts'),
    );

    for (const model of [Inline, Listed, Renamed, Default]) {
      expect(model[METADATA_FACTORY_NAME]()).toEqual({ name: {} });
    }
  });

  it('should load the metadata of an "export default class"', async () => {
    class InlineDefault {}

    await load(
      { default: InlineDefault },
      collectModelKeys('default.model.ts'),
    );

    expect(InlineDefault[METADATA_FACTORY_NAME]()).toEqual({ name: {} });
  });

  it('should skip a class that the module does not export', async () => {
    class Default {}

    await expect(
      load({ default: Default }, ['Missing']),
    ).resolves.toBeUndefined();
    expect(Default[METADATA_FACTORY_NAME]).toBeUndefined();
  });
});
