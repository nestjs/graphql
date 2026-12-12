import * as ts from 'typescript';
import { before } from '../../lib/plugin/compiler-plugin.js';
import { getDecoratorName } from '../../lib/plugin/utils/ast-utils.js';

const compilerOptions: ts.CompilerOptions = {
  module: ts.ModuleKind.ES2020,
  target: ts.ScriptTarget.ES2020,
  newLine: ts.NewLineKind.LineFeed,
  noEmitHelpers: true,
  experimentalDecorators: true,
  strict: true,
};

function transpile(source: string): string {
  const filename = 'user.model.ts';
  const fakeProgram = ts.createProgram([filename], compilerOptions);

  return ts.transpileModule(source, {
    compilerOptions,
    fileName: filename,
    transformers: {
      before: [before({}, fakeProgram)],
    },
  }).outputText;
}

function getMetadataFactory(output: string): string {
  const match = output.match(
    /static _GRAPHQL_METADATA_FACTORY\(\) {\s*return (.*);\s*}/,
  );
  return match?.[1] ?? '';
}

function parseFirstClassDecorator(decoratorSource: string): ts.Decorator {
  const sourceFile = ts.createSourceFile(
    'decorator.ts',
    `${decoratorSource}\nclass Sample {}`,
    ts.ScriptTarget.ES2020,
    true,
  );
  const classDecl = sourceFile.statements[0] as ts.ClassDeclaration;
  return ts.getDecorators(classDecl)![0];
}

describe('CLI plugin non-identifier decorators', () => {
  it('should not crash on property-access, curried, indexed, or parenthesized decorators', () => {
    const output = transpile(`
import { ObjectType } from '@nestjs/graphql';

const ns = { Track: (_target: any, _key?: string) => {} };
const makeDecorator = () => () => (_target: any, _key?: string) => {};
const decorators = [() => (_target: any, _key?: string) => {}];
const myDecorator = (_target: any, _key?: string) => {};

@ObjectType()
@ns.Track
@(myDecorator)
export class User {
  @makeDecorator()()
  @(decorators[0])()
  @ns.Track
  id: string;
}
`);

    expect(getMetadataFactory(output)).toEqual(
      '{ id: { type: () => String } }',
    );
  });

  it('should resolve property-access decorator names and return undefined for non-identifier expressions', () => {
    expect(getDecoratorName(parseFirstClassDecorator('@ns.Track'))).toBe(
      'Track',
    );
    expect(getDecoratorName(parseFirstClassDecorator('@ns.Track()'))).toBe(
      'Track',
    );
    expect(
      getDecoratorName(parseFirstClassDecorator('@makeDecorator()()')),
    ).toBeUndefined();
    expect(
      getDecoratorName(parseFirstClassDecorator('@(decorators[0])()')),
    ).toBeUndefined();
    expect(
      getDecoratorName(parseFirstClassDecorator('@(myDecorator)')),
    ).toBeUndefined();
  });
});
