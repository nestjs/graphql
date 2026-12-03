import * as fs from 'fs';
import * as ts from 'typescript';
import { InputType, InterfaceType, ObjectType } from '../../lib/index.js';
import { before } from '../../lib/plugin/compiler-plugin.js';
import { PluginOptions } from '../../lib/plugin/merge-options.js';
import { pluginDebugLogger } from '../../lib/plugin/plugin-debug-logger.js';
import { ModelClassVisitor } from '../../lib/plugin/visitors/model-class.visitor.js';
import {
  createCatDtoAltText,
  createCatDtoTextAltTranspiled,
} from './fixtures/create-cat-alt.dto.js';
import {
  createCatDtoText,
  createCatDtoTextTranspiled,
} from './fixtures/create-cat.dto.js';
import {
  deprecationDtoText,
  deprecationDtoTranspiled,
} from './fixtures/deprecation.dto.js';
import {
  nullableDtoText,
  nullableDtoTextTranspiled,
} from './fixtures/nullable.dto.js';

const defaultCompilerOptions: ts.CompilerOptions = {
  module: ts.ModuleKind.ES2020,
  target: ts.ScriptTarget.ES2020,
  newLine: ts.NewLineKind.LineFeed,
  noEmitHelpers: true,
  experimentalDecorators: true,
  strict: true,
};

function transpile(
  source: string,
  pluginOptions: PluginOptions,
  compilerOptions = defaultCompilerOptions,
): string {
  const filename = 'create-cat.input.ts';
  const fakeProgram = ts.createProgram([filename], compilerOptions);

  const result = ts.transpileModule(source, {
    compilerOptions: compilerOptions,
    fileName: 'test.input.ts',
    transformers: {
      before: [before(pluginOptions, fakeProgram)],
    },
  });

  return result.outputText;
}

function compileFiles(
  rootDir: string,
  file: string,
  pluginOptions: PluginOptions = {},
  compilerOptions = defaultCompilerOptions,
) {
  const caseDir = import.meta.dirname + rootDir;

  const options: ts.CompilerOptions = {
    ...compilerOptions,
    rootDir: caseDir,
    outDir: caseDir + '/actual',
  };

  const program = ts.createProgram([caseDir + '/' + file], options);

  program.emit(undefined, undefined, undefined, undefined, {
    before: [before(pluginOptions, program)],
  });

  const jsFile = file.replace(/\.ts$/, '.js');
  const actual = fs.readFileSync(caseDir + '/actual/' + jsFile).toString();
  const expected = fs.readFileSync(caseDir + '/expected/' + jsFile).toString();

  return { actual, expected };
}

describe('API model properties', () => {
  it('should add the metadata factory when no decorators exist', () => {
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.ES2020,
      target: ts.ScriptTarget.ES2020,
      newLine: ts.NewLineKind.LineFeed,
      noEmitHelpers: true,
      strict: true,
      experimentalDecorators: true,
    };
    const filename = 'create-cat.input.ts';
    const fakeProgram = ts.createProgram([filename], options);

    const result = ts.transpileModule(createCatDtoText, {
      compilerOptions: options,
      fileName: filename,
      transformers: {
        before: [before({}, fakeProgram)],
      },
    });
    expect(result.outputText).toEqual(createCatDtoTextTranspiled);
  });

  it('should add partial metadata factory when some decorators exist', () => {
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.ES2020,
      target: ts.ScriptTarget.ES2020,
      newLine: ts.NewLineKind.LineFeed,
      noEmitHelpers: true,
      strict: true,
      removeComments: true,
      experimentalDecorators: true,
    };
    const filename = 'create-cat.input.ts';
    const fakeProgram = ts.createProgram([filename], options);

    const result = ts.transpileModule(createCatDtoAltText, {
      compilerOptions: options,
      fileName: filename,
      transformers: {
        before: [
          before(
            {
              introspectComments: true,
            },
            fakeProgram,
          ),
        ],
      },
    });
    expect(result.outputText).toEqual(createCatDtoTextAltTranspiled);
  });

  it('should manage imports statements when code "downleveled"', () => {
    const compilerOptions: ts.CompilerOptions = {
      ...defaultCompilerOptions,
      module: ts.ModuleKind.CommonJS,
    };

    const { actual, expected } = compileFiles(
      '/cases/es5-eager-imports',
      'post.model.ts',
      {},
      compilerOptions,
    );

    expect(actual).toEqual(expected);
  });

  it('should create eager namespace imports for ESM output', () => {
    const compilerOptions: ts.CompilerOptions = {
      ...defaultCompilerOptions,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      target: ts.ScriptTarget.ES2022,
    };

    const { actual, expected } = compileFiles(
      '/cases/esm-eager-imports',
      'post.model.ts',
      {},
      compilerOptions,
    );

    expect(actual).toEqual(expected);
  });

  it('should support & understand nullable type unions', () => {
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.ES2020,
      target: ts.ScriptTarget.ES2020,
      newLine: ts.NewLineKind.LineFeed,
      noEmitHelpers: true,
      strict: true,
      experimentalDecorators: true,
    };
    const filename = 'nullable.input.ts';
    const fakeProgram = ts.createProgram([filename], options);

    const result = ts.transpileModule(nullableDtoText, {
      compilerOptions: options,
      fileName: filename,
      transformers: {
        before: [before({}, fakeProgram)],
      },
    });
    expect(result.outputText).toEqual(nullableDtoTextTranspiled);
  });

  it('should respect @deprecation tag from JsDoc', () => {
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.ES2020,
      target: ts.ScriptTarget.ES2020,
      newLine: ts.NewLineKind.LineFeed,
      noEmitHelpers: true,
      strict: true,
      experimentalDecorators: true,
    };
    const filename = 'deprecation.input.ts';
    const fakeProgram = ts.createProgram([filename], options);

    const result = ts.transpileModule(deprecationDtoText, {
      compilerOptions: options,
      fileName: filename,
      transformers: {
        before: [before({ introspectComments: true }, fakeProgram)],
      },
    });
    expect(result.outputText).toEqual(deprecationDtoTranspiled);
  });

  it('should process only classes decorated with one of supported decorators', () => {
    const source = `
@${ObjectType.name}()
class ObjectTypeModel {
  prop: string;
}

@${InputType.name}()
class InputTypeModel {
  prop: string;
}

@${InterfaceType.name}()
class InterfaceTypeModel {
  prop: string;
}

class NotAModel {
  prop: string;
}
`;

    const actual = transpile(source, {});
    expect(actual).toMatchInlineSnapshot(`
      "\"use strict\";
      let ObjectTypeModel = class ObjectTypeModel {
          static _GRAPHQL_METADATA_FACTORY() {
              return { prop: { type: () => String } };
          }
      };
      ObjectTypeModel = __decorate([
          ObjectType()
      ], ObjectTypeModel);
      let InputTypeModel = class InputTypeModel {
          static _GRAPHQL_METADATA_FACTORY() {
              return { prop: { type: () => String } };
          }
      };
      InputTypeModel = __decorate([
          InputType()
      ], InputTypeModel);
      let InterfaceTypeModel = class InterfaceTypeModel {
          static _GRAPHQL_METADATA_FACTORY() {
              return { prop: { type: () => String } };
          }
      };
      InterfaceTypeModel = __decorate([
          InterfaceType()
      ], InterfaceTypeModel);
      class NotAModel {
      }
      "
    `);
  });

  it('should process fields declared as getters ', () => {
    const source = `
@ObjectType()
class ObjectTypeModel {
  get prop(): string {}
}
`;

    const actual = transpile(source, {});
    expect(actual).toMatchInlineSnapshot(`
      "\"use strict\";
      let ObjectTypeModel = class ObjectTypeModel {
          get prop() { }
          static _GRAPHQL_METADATA_FACTORY() {
              return { prop: { type: () => String } };
          }
      };
      ObjectTypeModel = __decorate([
          ObjectType()
      ], ObjectTypeModel);
      "
    `);
  });

  describe('should add description from JSDoc to class decorators argument', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('when there are no arguments on decorator', () => {
      const source = `
/** Test Description */
@ObjectType()
class ObjectTypeModel {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toMatchInlineSnapshot(`
        "\"use strict\";
        /** Test Description */
        let ObjectTypeModel = class ObjectTypeModel {
            static _GRAPHQL_METADATA_FACTORY() {
                return {};
            }
        };
        ObjectTypeModel = __decorate([
            ObjectType({ description: \"Test Description\" })
        ], ObjectTypeModel);
        "
      `);
    });

    it('when there are arguments on decorator', () => {
      const source = `
/** Test1 Description */
@ObjectType({isAbstract: true})
class Test1Model {}

/** Test2 Description */
@ObjectType('name', {isAbstract: true})
class Test2Model {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toMatchInlineSnapshot(`
        "\"use strict\";
        /** Test1 Description */
        let Test1Model = class Test1Model {
            static _GRAPHQL_METADATA_FACTORY() {
                return {};
            }
        };
        Test1Model = __decorate([
            ObjectType({ description: \"Test1 Description\", isAbstract: true })
        ], Test1Model);
        /** Test2 Description */
        let Test2Model = class Test2Model {
            static _GRAPHQL_METADATA_FACTORY() {
                return {};
            }
        };
        Test2Model = __decorate([
            ObjectType('name', { description: \"Test2 Description\", isAbstract: true })
        ], Test2Model);
        "
      `);
    });

    it('should work if parameters passed as variable reference or function', () => {
      const source = `
/** test1 description */
@ObjectType('name', getOptions())
class Test1 {}

/** test2 description */
@ObjectType('name', options)
class Test2 {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toMatchInlineSnapshot(`
        "\"use strict\";
        /** test1 description */
        let Test1 = class Test1 {
            static _GRAPHQL_METADATA_FACTORY() {
                return {};
            }
        };
        Test1 = __decorate([
            ObjectType('name', { ...{ description: \"test1 description\" }, ...getOptions() })
        ], Test1);
        /** test2 description */
        let Test2 = class Test2 {
            static _GRAPHQL_METADATA_FACTORY() {
                return {};
            }
        };
        Test2 = __decorate([
            ObjectType('name', { ...{ description: \"test2 description\" }, ...options })
        ], Test2);
        "
      `);
    });

    it('when single string literal name is passed to class decorators', () => {
      const source = `
/** User description */
@ObjectType('CustomUser')
class UserModel {}

/** Input description */
@InputType('CustomInput')
class UserInput {}

/** Interface description */
@InterfaceType('CustomInterface')
class UserInterface {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toContain(
        `ObjectType('CustomUser', { description: "User description" })`,
      );
      expect(actual).toContain(
        `InputType('CustomInput', { description: "Input description" })`,
      );
      expect(actual).toContain(
        `InterfaceType('CustomInterface', { description: "Interface description" })`,
      );
    });

    it('when single template literal, parenthesized string, or as-const expression is passed', () => {
      const source = `
const prefix = 'App';

/** No-sub template */
@ObjectType(\`CustomName\`)
class NoSubModel {}

/** Interpolated template */
@ObjectType(\`\${prefix}Name\`)
class TemplateModel {}

/** Parenthesized string */
@ObjectType(('CustomParen'))
class ParenModel {}

/** Const assertion string */
@ObjectType('CustomConst' as const)
class ConstAssertionModel {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toContain(
        `ObjectType(\`CustomName\`, { description: "No-sub template" })`,
      );
      expect(actual).toContain(
        `ObjectType(\`\${prefix}Name\`, { description: "Interpolated template" })`,
      );
      expect(actual).toContain(
        `ObjectType(('CustomParen'), { description: "Parenthesized string" })`,
      );
      expect(actual).toContain(
        `ObjectType('CustomConst', { description: "Const assertion string" })`,
      );
    });

    it('when single TypeChecker-resolved string-like argument is passed', () => {
      const source = `
const NAME = 'CustomName';
const getName = (): string => 'DynamicName';
enum TypeNames {
  User = 'CustomUser',
  Admin = 'CustomAdmin',
}
declare const unionName: 'A' | 'B';
declare const enumName: TypeNames;

/** Const name */
@ObjectType(NAME)
export class ConstNameModel {}

/** Fn name */
@ObjectType(getName())
export class FnNameModel {}

/** Enum member name */
@ObjectType(TypeNames.User)
export class EnumMemberModel {}

/** Union string literal name */
@ObjectType(unionName)
export class UnionStringModel {}

/** Enum union name */
@ObjectType(enumName)
export class EnumTypeModel {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toContain(
        `ObjectType(NAME, { description: "Const name" })`,
      );
      expect(actual).toContain(
        `ObjectType(getName(), { description: "Fn name" })`,
      );
      expect(actual).toContain(
        `ObjectType(TypeNames.User, { description: "Enum member name" })`,
      );
      expect(actual).toContain(
        `ObjectType(unionName, { description: "Union string literal name" })`,
      );
      expect(actual).toContain(
        `ObjectType(enumName, { description: "Enum union name" })`,
      );
    });

    it('when single options variable or any-typed identifier is passed', () => {
      const debug = vi
        .spyOn(pluginDebugLogger, 'debug')
        .mockImplementation(() => undefined);

      const source = `
const opts = { isAbstract: true };
declare const anyArg: any;

/** Options var */
@ObjectType(opts)
export class OptsVarModel {}

/** Any arg */
@ObjectType(anyArg)
export class AnyArgModel {}
`;
      const actual = transpile(source, {
        introspectComments: true,
        debug: true,
      });

      expect(actual).toContain(
        `ObjectType({ ...{ description: "Options var" }, ...opts })`,
      );
      expect(actual).toContain(
        `ObjectType({ ...{ description: "Any arg" }, ...anyArg })`,
      );
      expect(debug).toHaveBeenCalledTimes(1);
      expect(debug).toHaveBeenCalledWith(
        'The single argument of a "@ObjectType()" decorator has the type "any", so it is treated as the decorator options rather than as the type name.',
      );

      debug.mockClear();
      transpile(source, { introspectComments: true });
      expect(debug).not.toHaveBeenCalled();
    });

    it('leaves mixed unions and spread arguments untouched', () => {
      const source = `
declare const maybeName: string | undefined;
declare const mixedArg: string | { isAbstract?: boolean };
declare const spreadArgs: [string];

/** Maybe name */
@ObjectType(maybeName)
export class MaybeNameModel {}

/** Mixed arg */
@ObjectType(mixedArg)
export class MixedArgModel {}

/** Spread args */
@ObjectType(...spreadArgs)
export class SpreadArgsModel {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toContain(`ObjectType(maybeName)`);
      expect(actual).not.toContain(`...maybeName`);
      expect(actual).toContain(`ObjectType(mixedArg)`);
      expect(actual).not.toContain(`...mixedArg`);
      expect(actual).toContain(`ObjectType(...spreadArgs)`);
      expect(actual).not.toContain(`"Spread args"`);
    });

    it('preserves explicit description over JSDoc on two-argument decorators', () => {
      const source = `
/** JSDoc description */
@ObjectType('CustomName', { description: 'Explicit' })
class ExplicitDescModel {}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toContain(
        `ObjectType('CustomName', { description: 'Explicit' })`,
      );
      expect(actual).not.toContain(`description: "JSDoc description"`);
    });

    it('does not add description to ArgsType while still generating metadata factory', () => {
      const source = `
/** Args description */
@ArgsType()
class FilterArgs {
  query: string;
}

/** Named args description */
@ArgsType('CustomArgs')
class NamedArgs {
  query: string;
}
`;
      const actual = transpile(source, { introspectComments: true });
      expect(actual).toContain(`ArgsType()\n`);
      expect(actual).not.toContain(`"Args description"`);
      expect(actual).toContain(`ArgsType('CustomArgs')`);
      expect(actual).not.toContain(`"Named args description"`);
      expect(actual).toContain(`query: { type: () => String }`);
    });
  });

  it('should amend Field decorator with introspection data', () => {
    const source = `
import { ID } from '@nestjs/graphql';

const field3Options = {nullable: true};

@ObjectType()
class Model {
   /**
   * Description
   */
   @Field(() => ID)
   field: string;

   /**
   * Description
   */
   @Field(() => ID, {nullable: true})
   field1: string;

   /**
   * Description
   */
   @Field({nullable: false})
   field2?: string;
   
   /**
   * Description
   */
   @Field(field3Options)
   field3: string;
   
   name: string;
}
`;

    const actual = transpile(source, { introspectComments: true });
    expect(actual).toMatchInlineSnapshot(`
      "import { ID } from '@nestjs/graphql';
      const field3Options = { nullable: true };
      let Model = class Model {
          static _GRAPHQL_METADATA_FACTORY() {
              return { name: { type: () => String } };
          }
      };
      __decorate([
          Field(() => ID, { description: \"Description\" })
      ], Model.prototype, \"field\", void 0);
      __decorate([
          Field(() => ID, { description: \"Description\", nullable: true })
      ], Model.prototype, \"field1\", void 0);
      __decorate([
          Field(() => String, { nullable: false, description: \"Description\" })
      ], Model.prototype, \"field2\", void 0);
      __decorate([
          Field(() => String, { ...{ description: \"Description\" }, ...field3Options })
      ], Model.prototype, \"field3\", void 0);
      Model = __decorate([
          ObjectType()
      ], Model);
      "
    `);
  });

  it('should treat a single-key string enum as an enum, not a string', () => {
    const source = `
enum MultipleEnum {
    One = 'One',
    Two = 'Two',
}

enum SingleEnum {
    Single = 'Single',
}

@ObjectType()
export class ClassA {
    multipleEnum: MultipleEnum;
    singleEnum: SingleEnum;
}
`;

    const actual = transpile(source, {});
    expect(actual).toContain('multipleEnum: { type: () => MultipleEnum }');
    expect(actual).toContain('singleEnum: { type: () => SingleEnum }');
  });
});

describe('API model properties: members the plugin cannot process', () => {
  const source = `
@ObjectType()
class Model {
   @Field()
   decorated: string;

   undecorated: string;
}
`;

  beforeEach(() => {
    vi.spyOn(
      ModelClassVisitor.prototype as any,
      'createFieldMetadata',
    ).mockImplementation(() => {
      throw new Error('Unsupported type');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should leave the members as written and log the error in debug mode', () => {
    const debug = vi
      .spyOn(pluginDebugLogger, 'debug')
      .mockImplementation(() => undefined);

    const actual = transpile(source, { debug: true });

    expect(actual).toContain('Field()');
    expect(actual).toContain('return {};');
    expect(debug).toHaveBeenCalledWith(
      'Could not process the member "decorated", so its "@Field()" decorator is left as written: Unsupported type',
    );
    expect(debug).toHaveBeenCalledWith(
      'Could not process the member "undecorated", so it is not added to the metadata: Unsupported type',
    );
  });

  it('should not log the error outside of debug mode', () => {
    const debug = vi
      .spyOn(pluginDebugLogger, 'debug')
      .mockImplementation(() => undefined);

    transpile(source, {});

    expect(debug).not.toHaveBeenCalled();
  });
});

describe('API model properties: type functions that are not inline arrows', () => {
  it('should keep a Field type function that is not an inline arrow function', () => {
    const source = `
import { Int } from '@nestjs/graphql';

enum Role {
  Member = 'member',
  Guest = 'guest',
}

const roleType = () => Role;
const fieldOptions = { nullable: true };
declare const untypedType: any;

@InputType()
class SignupInput {
   @Field(roleType)
   role: string;

   @Field(roleType, { nullable: true })
   secondaryRole?: string;

   @Field(function () { return Int; })
   seats: number;

   @Field((() => Int))
   parenthesized: number;

   @Field((() => Int) as any)
   cast: number;

   @Field(untypedType, { nullable: true })
   untyped: number;

   @Field(untypedType)
   ambiguous: number;

   @Field(fieldOptions)
   name?: string;

   @Field(undefined, { nullable: true })
   nickname: string;

   @Field(void 0, { nullable: true })
   alias: string;
}
`;

    const actual = transpile(source, {});
    expect(actual).toContain('Field(roleType, {})');
    expect(actual).toContain('Field(roleType, { nullable: true })');
    expect(actual).toContain('Field(function () { return Int; }, {})');
    expect(actual).toContain(`__decorate([
    Field((() => Int), {})
], SignupInput.prototype, "parenthesized", void 0);`);
    // The "as any" cast is erased by the emit
    expect(actual).toContain(`__decorate([
    Field((() => Int), {})
], SignupInput.prototype, "cast", void 0);`);
    expect(actual).toContain('Field(untypedType, { nullable: true })');
    // A single argument typed "any" is ambiguous and still read as options
    expect(actual).toContain('Field(() => Number, { ...{}, ...untypedType })');
    expect(actual).toContain(
      'Field(() => String, { ...{ nullable: true }, ...fieldOptions })',
    );
    expect(actual).toContain(`__decorate([
    Field(() => String, { nullable: true })
], SignupInput.prototype, "nickname", void 0);`);
    expect(actual).toContain(`__decorate([
    Field(() => String, { nullable: true })
], SignupInput.prototype, "alias", void 0);`);
  });
});

describe('API model properties: spread and computed members in options', () => {
  it('should amend Field decorator when its options contain a spread or a computed member', () => {
    const source = `
const sharedOptions = { description: 'Shared' };
const key = 'description';

enum Role {
    Member = 'member',
    Viewer = 'viewer',
}

@InputType()
export class Model {
   @Field({ ...sharedOptions })
   role: Role;

   @Field({ ...sharedOptions, nullable: true })
   role1: Role;

   @Field({ [key]: 'Computed' })
   role2?: Role;
}

/** model description */
@InputType({ ...sharedOptions })
export class Model1 {}
`;

    const actual = transpile(source, { introspectComments: true });
    expect(actual).toContain(
      'Field(() => Role, { ...{}, ...{ ...sharedOptions } })',
    );
    expect(actual).toContain(
      'Field(() => Role, { ...{}, ...{ ...sharedOptions, nullable: true } })',
    );
    expect(actual).toContain(
      "Field(() => Role, { ...{ nullable: true }, ...{ [key]: 'Computed' } })",
    );
    expect(actual).toContain(
      'InputType({ ...{ description: "model description" }, ...{ ...sharedOptions } })',
    );
  });
});

describe('API model properties: arrays of optional items', () => {
  it('should keep the array depth when the item type is a union with undefined', () => {
    const source = `
type Maybe<T> = T | undefined;

@InputType()
export class Guest {
    name: string;
}

@InputType()
export class InviteInput {
    teamIds: Maybe<string>[];
    scores: (number | undefined)[];
    matrix: Maybe<string>[][];
    guests: Maybe<Guest>[];
    optionalIds?: Maybe<string>[];

    @Field()
    tags: Maybe<string>[];
}
`;

    const actual = transpile(source, {});
    expect(actual).toContain('teamIds: { type: () => [String] }');
    expect(actual).toContain('scores: { type: () => [Number] }');
    expect(actual).toContain('matrix: { type: () => [[String]] }');
    expect(actual).toMatch(/guests: \{ type: \(\) => \[(\w+\.)?Guest\] \}/);
    expect(actual).toContain(
      'optionalIds: { nullable: true, type: () => [String] }',
    );
    expect(actual).toContain('Field(() => [String], {})');
  });
});

describe('API model properties: Promise, Observable and import look-alikes', () => {
  it('should not mistake a type for a Promise, an Observable or an import because of its name or path', () => {
    const source = `
enum PromiseToPayStatus {
    Proposed = 'PROPOSED',
    Kept = 'KEPT',
}

enum ReimportMode {
    Full = 'FULL',
    Delta = 'DELTA',
}

export enum ObservableKind {
    Hot = 'HOT',
    Cold = 'COLD',
}

export enum Role {
    Admin = 'ADMIN',
    User = 'USER',
}

@InputType()
export class Payer {
    name: string;
}

@InputType()
export class PayInput {
    @Field()
    status: PromiseToPayStatus;

    @Field()
    mode: ReimportMode;

    @Field()
    kind: ObservableKind;

    @Field()
    role: Role;

    @Field()
    cosigner: Payer;

    payer: Payer;
    previousStatus: PromiseToPayStatus;
    lazyStatus: Promise<PromiseToPayStatus>;
    lazyRole: Promise<Role>;
}
`;
    const options: ts.CompilerOptions = {
      ...defaultCompilerOptions,
      module: ts.ModuleKind.CommonJS,
    };
    // Exported types are printed with the path of the file they come from
    const filename = 'PromisePay/pay.input.ts';
    const fakeProgram = ts.createProgram([filename], options);

    const actual = ts.transpileModule(source, {
      compilerOptions: options,
      fileName: filename,
      transformers: {
        before: [before({}, fakeProgram)],
      },
    }).outputText;

    expect(actual).toContain('Field(() => PromiseToPayStatus, {})');
    expect(actual).toContain('Field(() => ReimportMode, {})');
    expect(actual).toContain(
      'Field(() => require("./pay.input").ObservableKind, {})',
    );
    expect(actual).toContain('Field(() => require("./pay.input").Role, {})');
    expect(actual).toContain('Field(() => require("./pay.input").Payer, {})');
    expect(actual).toContain(
      'payer: { type: () => require("./pay.input").Payer }',
    );
    expect(actual).toContain(
      'previousStatus: { type: () => PromiseToPayStatus }',
    );
    expect(actual).toContain('lazyStatus: { type: () => PromiseToPayStatus }');
    expect(actual).toContain(
      'lazyRole: { type: () => require("./pay.input").Role }',
    );
  });
});
