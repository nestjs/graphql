import 'reflect-metadata';
import { graphql, parse } from 'graphql';
import { buildMercuriusFederatedSchema } from '../../lib/utils/build-mercurius-federated-schema.util.js';
import { printSubgraphSdl } from '../../lib/utils/print-subgraph-sdl.util.js';

vi.mock(
  '../../lib/utils/print-subgraph-sdl.util.js',
  async (importOriginal) => {
    const original = await importOriginal<
      typeof import('../../lib/utils/print-subgraph-sdl.util.js')
    >();
    return {
      ...original,
      printSubgraphSdl: vi.fn(original.printSubgraphSdl),
    };
  },
);

describe('buildMercuriusFederatedSchema', () => {
  const typeDefs = parse(`
    type Post @key(fields: "id") {
      id: ID!
    }

    type Query {
      getPosts: [Post]
    }
  `);

  it('should expose the subgraph SDL through the "_service" field', async () => {
    const schema = buildMercuriusFederatedSchema({ typeDefs, resolvers: {} });

    const { data, errors } = await graphql({
      schema,
      source: '{ _service { sdl } }',
    });

    expect(errors).toBeUndefined();
    expect(data).toEqual({
      _service: {
        sdl: `type Post @key(fields: "id") {
  id: ID!
}

type Query @extends {
  getPosts: [Post]
}`,
      },
    });
  });

  it('should not print the SDL again each time the "_service" field is resolved', async () => {
    const schema = buildMercuriusFederatedSchema({ typeDefs, resolvers: {} });
    vi.mocked(printSubgraphSdl).mockClear();

    const { data, errors } = await graphql({
      schema,
      source: '{ a: _service { __typename } b: _service { sdl } }',
    });

    expect(errors).toBeUndefined();
    expect(data.a).toEqual({ __typename: '_Service' });
    expect(data.b).toEqual({ sdl: expect.stringContaining('type Post') });
    expect(printSubgraphSdl).not.toHaveBeenCalled();
  });
});
