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

      it('should keep path segments containing "index" when not ending in "/index"', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/dependency/indexed-store/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference:
            'require("dependency/indexed-store/author.model").Author',
          importPath: 'dependency/indexed-store/author.model',
        });
      });

      it('should keep path segments containing "@types" when not a "@types/" scope', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/dependency/@types-helper/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference:
            'require("dependency/@types-helper/author.model").Author',
          importPath: 'dependency/@types-helper/author.model',
        });
      });

      it('should keep relative paths containing "node_modules" as part of a segment name', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/my_node_modules/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("./my_node_modules/author.model").Author',
          importPath: './my_node_modules/author.model',
        });
      });

      it('should keep the full path of a nested package', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/.pnpm/dependency@1.0.0/node_modules/dependency/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference:
            'require(".pnpm/dependency@1.0.0/node_modules/dependency/author.model").Author',
          importPath:
            '.pnpm/dependency@1.0.0/node_modules/dependency/author.model',
        });
      });

      it('should shorten the path of a nested @types package', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/.pnpm/@types+dependency@1.0.0/node_modules/@types/dependency/index").Author',
          '/root/project/src/post.model.ts',
          { readonly: false },
        );

        expect(actual).toStrictEqual({
          typeReference: 'require("dependency").Author',
          importPath: 'dependency',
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

      it('should use the name of a nested package', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/node_modules/.pnpm/dependency@1.0.0/node_modules/dependency/index").Author',
          '/root/project/src/post.model.ts',
          { readonly: false, esmCompatible: true },
        );

        expect(actual).toStrictEqual({
          typeReference: '(await import("dependency")).Author',
          importPath: 'dependency',
          typeName: 'Author',
        });
      });

      it('should append an extension to relative paths containing "node_modules" in a segment name', () => {
        const actual = replaceImportPath(
          'import("/root/project/src/my_node_modules/author.model").Author',
          '/root/project/src/post.model.ts',
          { readonly: false, esmCompatible: true },
        );

        expect(actual).toStrictEqual({
          typeReference:
            '(await import("./my_node_modules/author.model.js")).Author',
          importPath: './my_node_modules/author.model.js',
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
