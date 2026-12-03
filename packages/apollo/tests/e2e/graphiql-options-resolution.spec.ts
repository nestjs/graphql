import { ApplicationConfig, HttpAdapterHost } from '@nestjs/core';
import { GraphQLFactory, ResolverDecoratorHost } from '@nestjs/graphql';
import { Test } from '@nestjs/testing';
import { ApolloDriver } from '../../lib/drivers/index.js';
import { GraphiQLPlaygroundPlugin } from '../../lib/graphiql/graphiql-playground.plugin.js';
import { ApolloDriverConfig } from '../../lib/interfaces/index.js';

/**
 * `graphiql` takes precedence over the deprecated `playground` alias, and only
 * when neither is set does the environment decide. Every combination has to
 * resolve to exactly one landing page plugin - never none, which would let
 * Apollo fall back to its own landing page.
 */
describe('GraphiQL landing page resolution', () => {
  let driver: ApolloDriver;
  let applicationConfig: ApplicationConfig;
  let initialNodeEnv: string | undefined;

  beforeEach(async () => {
    initialNodeEnv = process.env.NODE_ENV;
    applicationConfig = new ApplicationConfig();

    const moduleRef = await Test.createTestingModule({
      providers: [
        ApolloDriver,
        ResolverDecoratorHost,
        { provide: ApplicationConfig, useValue: applicationConfig },
        { provide: HttpAdapterHost, useValue: {} },
        { provide: GraphQLFactory, useValue: {} },
      ],
    }).compile();

    driver = moduleRef.get(ApolloDriver);
  });

  afterEach(() => {
    if (initialNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = initialNodeEnv;
    }
  });

  async function resolvePlugins(
    options: Partial<ApolloDriverConfig>,
    nodeEnv: string,
  ) {
    process.env.NODE_ENV = nodeEnv;
    const merged = await driver.mergeDefaultOptions(
      options as ApolloDriverConfig,
    );
    return merged.plugins ?? [];
  }

  async function renderGraphiQLHtml(
    options: Partial<ApolloDriverConfig>,
    nodeEnv = 'development',
  ) {
    const plugins = await resolvePlugins(options, nodeEnv);
    const plugin = plugins.find(
      (p): p is GraphiQLPlaygroundPlugin =>
        p instanceof GraphiQLPlaygroundPlugin,
    );
    expect(plugin).toBeDefined();
    const { renderLandingPage } = await plugin!.serverWillStart();
    const { html } = await renderLandingPage();
    return html;
  }

  const enabled: [string, Partial<ApolloDriverConfig>, string][] = [
    ['neither option is set outside production', {}, 'development'],
    ['"graphiql" is true in production', { graphiql: true }, 'production'],
    ['"playground" is true in production', { playground: true }, 'production'],
    [
      '"graphiql" is an options object in production',
      { graphiql: {} },
      'production',
    ],
    [
      '"graphiql" is true and "playground" is false',
      { graphiql: true, playground: false },
      'development',
    ],
  ];

  const disabled: [string, Partial<ApolloDriverConfig>, string][] = [
    ['neither option is set in production', {}, 'production'],
    [
      '"graphiql" is false outside production',
      { graphiql: false },
      'development',
    ],
    [
      '"playground" is false outside production',
      { playground: false },
      'development',
    ],
    [
      '"graphiql" is false and "playground" is true',
      { graphiql: false, playground: true },
      'development',
    ],
  ];

  it.each(enabled)('registers GraphiQL when %s', async (_, options, env) => {
    const plugins = await resolvePlugins(options, env);
    expect(
      plugins.some((plugin) => plugin instanceof GraphiQLPlaygroundPlugin),
    ).toBe(true);
  });

  it.each(disabled)(
    'disables the landing page when %s',
    async (_, options, env) => {
      const plugins = await resolvePlugins(options, env);
      expect(
        plugins.some((plugin) => plugin instanceof GraphiQLPlaygroundPlugin),
      ).toBe(false);
      // The disabling plugin has to be registered explicitly, otherwise Apollo
      // serves its own default landing page.
      expect(
        plugins.some(
          (plugin) =>
            (plugin as { __internal_plugin_id__?: string })
              .__internal_plugin_id__ === 'LandingPageDisabled',
        ),
      ).toBe(true);
    },
  );

  it('does not mutate the "graphiql" options object supplied by the user', async () => {
    const graphiql = {};
    await resolvePlugins({ graphiql, path: '/graphql' }, 'development');

    expect(graphiql).toEqual({});
  });

  it('sets GraphiQL url and subscriptionUrl with global prefix on default path', async () => {
    applicationConfig.setGlobalPrefix('api/v1');
    const html = await renderGraphiQLHtml({ useGlobalPrefix: true });

    expect(html).toContain("url: '/api/v1/graphql'");
    expect(html).toContain("subscriptionUrl: '/api/v1/graphql'");
  });

  it('sets GraphiQL url with normalized path and global prefix', async () => {
    applicationConfig.setGlobalPrefix('api/v1/');
    const html = await renderGraphiQLHtml({
      useGlobalPrefix: true,
      path: 'custom/',
    });

    expect(html).toContain("url: '/api/v1/custom'");
  });

  it('normalizes GraphiQL url when path has no leading slash and no global prefix', async () => {
    const html = await renderGraphiQLHtml({ path: 'custom/' });

    expect(html).toContain("url: '/custom'");
  });

  it('does not apply global prefix to GraphiQL url when useGlobalPrefix is false or omitted', async () => {
    applicationConfig.setGlobalPrefix('api/v1');

    const htmlOmitted = await renderGraphiQLHtml({});
    expect(htmlOmitted).toContain("url: '/graphql'");

    const htmlFalse = await renderGraphiQLHtml({ useGlobalPrefix: false });
    expect(htmlFalse).toContain("url: '/graphql'");
  });

  it('preserves explicit graphiql.url when useGlobalPrefix is true', async () => {
    applicationConfig.setGlobalPrefix('api/v1');
    const html = await renderGraphiQLHtml({
      useGlobalPrefix: true,
      graphiql: { url: 'https://proxy.example.com/graphql' },
    });

    expect(html).toContain("url: 'https://proxy.example.com/graphql'");
  });

  it('sets GraphiQL url with global prefix when deprecated playground alias is true in production', async () => {
    applicationConfig.setGlobalPrefix('api/v1');
    const html = await renderGraphiQLHtml(
      { useGlobalPrefix: true, playground: true },
      'production',
    );

    expect(html).toContain("url: '/api/v1/graphql'");
  });

  it('keeps user plugins ahead of GraphiQL plugin without mutating user arrays or graphiql object', async () => {
    applicationConfig.setGlobalPrefix('api/v1');
    const customPlugin = {};
    const userPlugins = [customPlugin];
    const graphiql = {};

    const plugins = await resolvePlugins(
      {
        plugins: userPlugins,
        graphiql,
        useGlobalPrefix: true,
      },
      'development',
    );

    expect(plugins[0]).toBe(customPlugin);
    expect(plugins.some((p) => p instanceof GraphiQLPlaygroundPlugin)).toBe(
      true,
    );
    expect(userPlugins).toEqual([customPlugin]);
    expect(graphiql).toEqual({});
  });
});
