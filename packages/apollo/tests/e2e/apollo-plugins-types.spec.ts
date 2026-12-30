import * as path from 'path';
import * as ts from 'typescript';

const SOURCE = `
import { ApolloServerPlugin } from '@apollo/server';
import { ApolloServerPluginCacheControl } from '@apollo/server/plugin/cacheControl';
import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriverConfig } from '../../lib/index.js';

class LoggingPlugin implements ApolloServerPlugin {
  async requestDidStart() {}
}

export const config: ApolloDriverConfig = {
  plugins: [
    ApolloServerPluginLandingPageLocalDefault(),
    ApolloServerPluginCacheControl({ defaultMaxAge: 5 }),
    new LoggingPlugin(),
    {
      async requestDidStart({ request }) {
        // @ts-expect-error The type of the context is inferred
        request.unknown;
        return {
          async willSendResponse({ response }) {
            response.http.headers.set('x-query', request.query ?? '');
          },
        };
      },
    },
    // @ts-expect-error There is no such hook
    { async requestDidStrat() {} },
  ],
};
`;

describe('Types of the Apollo Server plugins', () => {
  // A CommonJS and an ES module file, which TypeScript gives different typings
  // of "@apollo/server".
  const fileNames = ['app.module.cts', 'app.module.mts'].map((name) =>
    path.join(import.meta.dirname, name).replace(/\\/g, '/'),
  );
  let program: ts.Program;

  beforeAll(() => {
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.NodeNext,
      target: ts.ScriptTarget.ES2023,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      experimentalDecorators: true,
      types: ['node'],
      paths: { '@nestjs/graphql': ['../../../graphql/lib/index.ts'] },
      pathsBasePath: import.meta.dirname,
    };
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile } = host;
    host.fileExists = (file) => fileNames.includes(file) || fileExists(file);
    host.readFile = (file) =>
      fileNames.includes(file) ? SOURCE : readFile(file);
    program = ts.createProgram(fileNames, options, host);
  }, 60_000);

  it.each(fileNames.map((file) => [path.basename(file), file]))(
    'should accept the plugins of "@apollo/server" in %s',
    (_, file) => {
      const errors = program
        .getSemanticDiagnostics(program.getSourceFile(file))
        .map(({ messageText }) =>
          ts.flattenDiagnosticMessageText(messageText, '\n'),
        );

      expect(errors).toEqual([]);
    },
    60_000,
  );
});
