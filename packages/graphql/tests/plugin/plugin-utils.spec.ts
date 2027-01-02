import { replaceImportPath } from '../../lib/plugin/utils/plugin-utils.js';

describe('plugin-utils', () => {
  describe('replaceImportPath', () => {
    it('should leave a local type with "import" in its name untouched', () => {
      const actual = replaceImportPath(
        'ReimportMode',
        '/root/project/src/post.model.ts',
        { readonly: false },
      );

      expect(actual).toStrictEqual({
        typeReference: 'ReimportMode',
        importPath: null,
      });
    });

    describe('when "readonly" is false', () => {
      it('should replace path to relative', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("./author.model").Author',
          importPath: './author.model',
        });
      });

      it('should shorten path if it points to node_modules', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/dependency/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("dependency/author.model").Author',
          importPath: 'dependency/author.model',
        });
      });

      it('should shorten path if it points to node_modules/@types', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/@types/dependency/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("dependency/author.model").Author',
          importPath: 'dependency/author.model',
        });
      });

      it('should shorten path if it points to dependency index file', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/dependency/index").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("dependency").Author',
          importPath: 'dependency',
        });
      });
    });

    describe('when TypeScript escapes characters of the path', () => {
      it('should replace path to relative in a project folder with non-ASCII characters', () => {
        const actual = replaceImportPath(
          'import("C:/Users/Jos\\u00E9/project/src/author.model").Author',
          'C:/Users/José/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("./author.model").Author',
          importPath: './author.model',
        });
      });

      it('should keep the non-ASCII characters of a source folder', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/usu\\u00E1rios/\\uD83D\\uDE80.model").Usuario',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("./usuários/🚀.model").Usuario',
          importPath: './usuários/🚀.model',
        });
      });

      it('should replace path to relative in "readonly" mode', () => {
        const actual = replaceImportPath(
          'import("/root/\\u9879\\u76EE/src/author.model").Author',
          '/root/项目/src/posts/post.model.ts',
          { readonly: true, pathToSource: '/root/项目/src' },
        );

        expect(actual).toStrictEqual({
          typeReference: 'await import("./author.model")',
          typeName: 'Author',
          importPath: './author.model',
        });
      });
    });

    describe('when "esmCompatible" is true', () => {
      it('should strip import attributes and append the output extension', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/author.model", { with: { "resolution-mode": "import" } }).Author',
          '/root/project/src/post.model.ts',
          { readonly: false, esmCompatible: true },
        );

        expect(actual).toStrictEqual({
          typeReference: '(await import("./author.model.js")).Author',
          importPath: './author.model.js',
          typeName: 'Author',
        });
      });

      it('should use the ".mjs" extension for ".mts" files', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/author.model").Author',
          '/root/project/src/post.model.mts',
          { readonly: false, esmCompatible: true },
        );

        expect(actual.importPath).toEqual('./author.model.mjs');
      });

      it('should not append an extension to a bare specifier', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/dependency/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false, esmCompatible: true },
        );

        expect(actual).toStrictEqual({
          typeReference: '(await import("dependency/author.model")).Author',
          importPath: 'dependency/author.model',
          typeName: 'Author',
        });
      });

      it('should append the output extension in "readonly" mode', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/author.model", { with: { "resolution-mode": "import" } }).Author',
          '/root/project/src/post.model.ts',
          {
            readonly: true,
            esmCompatible: true,
            pathToSource: '/root/project/src',
          },
        );

        expect(actual).toStrictEqual({
          typeReference: 'await import("./author.model.js")',
          importPath: './author.model.js',
          typeName: 'Author',
        });
      });
    });

    describe('when "readonly" is true', () => {
      it('should replace path to relative', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: true, pathToSource: '/root/project/src' },
        );

        expect(actual).toStrictEqual({
          typeReference: 'await import("./author.model")',
          importPath: './author.model',
          typeName: 'Author',
        });
      });

      it('should shorten path if it points to node_modules', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/dependency/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: true, pathToSource: '/root/project/src' },
        );

        expect(actual).toStrictEqual({
          typeReference: 'await import("dependency/author.model")',
          importPath: 'dependency/author.model',
          typeName: 'Author',
        });
      });

      it('should shorten path if it points to node_modules/@types', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/@types/dependency/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: true, pathToSource: '/root/project/src' },
        );

        expect(actual).toStrictEqual({
          typeReference: 'await import("dependency/author.model")',
          importPath: 'dependency/author.model',
          typeName: 'Author',
        });
      });

      it('should shorten path if it points to dependency index file', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/dependency/index").Author',
          '/root/project/src/post.model.ts',
          { readonly: true, pathToSource: '/root/project/src' },
        );

        expect(actual).toStrictEqual({
          typeReference: 'await import("dependency")',
          importPath: 'dependency',
          typeName: 'Author',
        });
      });
    });
  });
});
