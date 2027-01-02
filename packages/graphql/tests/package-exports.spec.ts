import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

const packageDir = join(import.meta.dirname, '..');
const files = readdirSync(join(packageDir, 'lib'), {
  encoding: 'utf8',
  recursive: true,
})
  .filter((file) => file.endsWith('.ts'))
  .map((file) => file.replace(/\\/g, '/').replace(/\.ts$/, ''));

describe('package.json "exports" map', () => {
  let sandboxDir: string;
  let distDir: string;
  let resolve: (specifier: string) => string;

  beforeAll(() => {
    // The tests run without a build, so this installs a package that has empty
    // files in place of the built ones
    sandboxDir = realpathSync(mkdtempSync(join(tmpdir(), 'graphql-exports-')));
    const installedDir = join(sandboxDir, 'node_modules', '@nestjs', 'graphql');
    distDir = join(installedDir, 'dist');
    for (const file of files) {
      mkdirSync(dirname(join(distDir, file)), { recursive: true });
      writeFileSync(join(distDir, `${file}.js`), '');
      writeFileSync(join(distDir, `${file}.d.ts`), '');
    }
    copyFileSync(
      join(packageDir, 'package.json'),
      join(installedDir, 'package.json'),
    );
    resolve = createRequire(join(sandboxDir, 'index.js')).resolve;
  });

  afterAll(() => rmSync(sandboxDir, { recursive: true, force: true }));

  it.each([
    ['', '.js'],
    ['.js', '.js'],
    ['.d.ts', '.d.ts'],
  ])('should resolve "dist/<file>%s" to "dist/<file>%s"', (ext, expected) => {
    for (const file of files) {
      expect(resolve(`@nestjs/graphql/dist/${file}${ext}`)).toBe(
        join(distDir, `${file}${expected}`),
      );
    }
  });

  it('should resolve each directory that has an index file', () => {
    const indexes = files.filter((file) => /(^|\/)index$/.test(file));

    for (const index of indexes) {
      expect(resolve(dirname(`@nestjs/graphql/dist/${index}`))).toBe(
        join(distDir, `${index}.js`),
      );
    }
  });
});
