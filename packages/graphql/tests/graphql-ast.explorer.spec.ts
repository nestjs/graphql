import {
  DefinitionsGeneratorOptions,
  GraphQLAstExplorer,
} from '../lib/index.js';
import { gql } from 'graphql-tag';

describe('GraphQLAstExplorer', () => {
  describe('explore', () => {
    it('should mark non-nullable fields with arguments as required', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        type Cat {
          id: Int!
          name: String!
          weight(unit: String!): Int!
        }

        type Query {
          cat(id: ID!): Cat
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        {},
      );

      const catType = (sourceFile.getStructure().statements as any[]).find(
        (statement) => statement.name === 'Cat',
      );
      const weightField = catType.properties.find(
        (prop: any) => prop.name === 'weight',
      );
      expect(weightField.hasQuestionToken).toBe(false);
    });

    it('should keep root resolver fields required when skipResolverArgs is true', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        type User {
          id: ID!
          email: String!
        }

        type Mutation {
          signIn(login: String!, password: String!): User!
          signUp: User!
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        { skipResolverArgs: true },
      );

      const mutationType = (sourceFile.getStructure().statements as any[]).find(
        (statement) => statement.name === 'IMutation',
      );
      const signIn = mutationType.properties.find(
        (prop: any) => prop.name === 'signIn',
      );
      const signUp = mutationType.properties.find(
        (prop: any) => prop.name === 'signUp',
      );

      expect(signIn.hasQuestionToken).toBe(false);
      expect(signUp.hasQuestionToken).toBe(false);
    });

    it('should not emit descriptions as TSDoc comments by default', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        """
        A feline animal.
        """
        type Cat {
          """
          The name of the cat.
          """
          name: String!
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        {},
      );

      expect(sourceFile.getFullText()).not.toContain('A feline animal.');
      expect(sourceFile.getFullText()).not.toContain('The name of the cat.');
    });

    it('should emit descriptions as TSDoc comments when "emitDescriptions" is enabled', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        """
        A feline animal.
        """
        type Cat {
          """
          The name of the cat.
          """
          name: String!
        }

        """
        The available colors.
        """
        enum Color {
          """
          The color red.
          """
          RED
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        { emitDescriptions: true },
      );
      const text = sourceFile.getFullText();

      expect(text).toContain('/** A feline animal. */');
      expect(text).toContain('/** The name of the cat. */');
      expect(text).toContain('/** The available colors. */');
      expect(text).toContain('/** The color red. */');
    });

    it('should emit valid parameters when an optional argument precedes a required one', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        type Query {
          search(
            cursor: String
            limit: Int!
            query: String
            teamId: ID!
          ): [String!]!
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        {},
      );

      const queryType = (sourceFile.getStructure().statements as any[]).find(
        (statement) => statement.name === 'IQuery',
      );
      const searchMethod = queryType.methods.find(
        (method: any) => method.name === 'search',
      );
      const parameters = Object.fromEntries(
        searchMethod.parameters.map((param: any) => [param.name, param]),
      );

      expect(parameters.cursor.hasQuestionToken).toBe(false);
      expect(parameters.cursor.type).toBe('Nullable<string> | undefined');
      expect(parameters.limit.hasQuestionToken).toBe(false);
      expect(parameters.limit.type).toBe('number');
      expect(parameters.query.hasQuestionToken).toBe(false);
      expect(parameters.query.type).toBe('Nullable<string> | undefined');
      expect(parameters.teamId.hasQuestionToken).toBe(false);
      expect(parameters.teamId.type).toBe('string');
    });

    it('should keep trailing optional arguments question-marked', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        type Query {
          users(limit: Int!, cursor: String): [String!]!
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        {},
      );

      const queryType = (sourceFile.getStructure().statements as any[]).find(
        (statement) => statement.name === 'IQuery',
      );
      const usersMethod = queryType.methods.find(
        (method: any) => method.name === 'users',
      );
      const parameters = Object.fromEntries(
        usersMethod.parameters.map((param: any) => [param.name, param]),
      );

      expect(parameters.limit.hasQuestionToken).toBe(false);
      expect(parameters.cursor.hasQuestionToken).toBe(true);
      expect(parameters.cursor.type).toBe('Nullable<string>');
    });

    it('should escape comment terminators in emitted descriptions', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        type Query {
          """
          Runs on the cron schedule */5 * * * *.
          """
          jobs: [String!]!
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        { emitDescriptions: true },
      );
      const syntacticDiagnostics = sourceFile
        .getProject()
        .getProgram()
        .compilerObject.getSyntacticDiagnostics(sourceFile.compilerNode);

      expect(syntacticDiagnostics).toHaveLength(0);
      expect(sourceFile.getFullText()).toContain(
        '/** Runs on the cron schedule *\\/5 * * * *. */',
      );
    });

    it('should emit the GraphQL type name as the "__typename" value', async () => {
      const astExplorer = new GraphQLAstExplorer();

      const document = gql`
        type Cat {
          id: Int!
        }

        type Query {
          cat: Cat
        }
      `;

      const sourceFile = await astExplorer.explore(
        document,
        '/dev/null',
        'interface',
        {
          emitTypenameField: true,
          typeName: (name: string) => `${name}Schema`,
        },
      );

      const statements = sourceFile.getStructure().statements as any[];
      const getTypenameField = (name: string) =>
        statements
          .find((statement) => statement.name === name)
          .properties.find((prop: any) => prop.name === '__typename');

      expect(getTypenameField('CatSchema').type).toBe("'Cat'");
      expect(getTypenameField('IQuery').type).toBe("'Query'");
    });

    describe('when the schema has lowercase type names', () => {
      const document = gql`
        scalar timestamptz

        enum sort_order {
          asc
          desc
        }

        interface animal {
          createdAt: timestamptz!
        }

        type cat implements animal {
          createdAt: timestamptz!
        }

        type dog implements animal {
          createdAt: timestamptz!
        }

        union pet = cat | dog

        input pets_filter {
          order: sort_order
        }

        type Query {
          pets(filter: pets_filter!): [pet!]!
        }
      `;

      it.each<[string, DefinitionsGeneratorOptions]>([
        ['by default', {}],
        ['when "enumsAsTypes" is enabled', { enumsAsTypes: true }],
        ['when "typeName" is used', { typeName: (name) => `my_${name}` }],
      ])('should only refer to types it declares %s', async (_, options) => {
        const sourceFile = await new GraphQLAstExplorer().explore(
          document,
          'graphql.ts',
          'class',
          options,
        );
        const diagnostics = sourceFile
          .getPreEmitDiagnostics()
          .map((diagnostic) => diagnostic.getMessageText());

        expect(diagnostics).toEqual([]);
      });

      it('should keep the names of scalars, enums, and unions', async () => {
        const sourceFile = await new GraphQLAstExplorer().explore(
          document,
          '/dev/null',
          'class',
          {},
        );
        const definitions = sourceFile.getFullText();

        expect(definitions).toContain('export type timestamptz = any;');
        expect(definitions).toContain('createdAt: timestamptz;');
        expect(definitions).toContain('export enum sort_order {');
        expect(definitions).toContain('order?: Nullable<sort_order>;');
        expect(definitions).toContain('export type pet = Cat | Dog;');
        expect(definitions).toContain('pets(filter: Pets_filter): pet[]');
      });
    });

    describe('when the schema declares a "Date" scalar', () => {
      const document = gql`
        scalar Date

        type Cat {
          birthday: Date!
        }
      `;

      const generate = async (options: DefinitionsGeneratorOptions) => {
        const sourceFile = await new GraphQLAstExplorer().explore(
          document,
          '/dev/null',
          'interface',
          options,
        );
        return sourceFile.getFullText();
      };

      it('should use the built-in "Date" type by default', async () => {
        const definitions = await generate({});

        expect(definitions).toContain('birthday: Date;');
        expect(definitions).not.toContain('type Date');
      });

      it('should declare the name that "typeName" gives it', async () => {
        const definitions = await generate({
          typeName: (name: string) => `${name}Schema`,
        });

        expect(definitions).toContain('birthday: DateSchema;');
        expect(definitions).toContain('export type DateSchema = Date;');
      });

      it('should apply "customScalarTypeMapping"', async () => {
        const definitions = await generate({
          customScalarTypeMapping: { Date: 'string' },
        });

        expect(definitions).toContain('export type Date = string;');
      });

      it('should keep the built-in "Date" for the mappings that refer to it', async () => {
        const sourceFile = await new GraphQLAstExplorer().explore(
          gql`
            scalar Date
            scalar DateTime
          `,
          '/dev/null',
          'interface',
          {
            customScalarTypeMapping: {
              Date: 'Date | string',
              DateTime: 'Date',
            },
          },
        );
        const definitions = sourceFile.getFullText();

        expect(definitions).toContain(
          'export type Date = globalThis.Date | string;',
        );
        expect(definitions).toContain(
          'export type DateTime = globalThis.Date;',
        );
      });

      it('should not declare a type that refers to itself', async () => {
        const definitions = await generate({
          customScalarTypeMapping: { Date },
        });

        expect(definitions).not.toContain('type Date');
      });
    });

    it('should refer to root types by their declared names when "typeName" is used', async () => {
      const sourceFile = await new GraphQLAstExplorer().explore(
        gql`
          schema {
            query: RootQuery
            mutation: Mutation
          }

          type RootQuery {
            cats: [String!]!
          }

          type Mutation {
            createCat: CreateCatPayload!
          }

          type CreateCatPayload {
            query: RootQuery!
            mutation: Mutation
            mutations: [Mutation!]!
          }
        `,
        'graphql.ts',
        'interface',
        { typeName: (name: string) => `${name}Schema` },
      );
      const diagnostics = sourceFile
        .getPreEmitDiagnostics()
        .map((diagnostic) => diagnostic.getMessageText());
      const definitions = sourceFile.getFullText();

      expect(diagnostics).toEqual([]);
      expect(definitions).toContain('RootQuery: RootQuerySchema;');
      expect(definitions).toContain('Mutation: IMutation;');
      expect(definitions).toContain('query: RootQuerySchema;');
      expect(definitions).toContain('mutation?: Nullable<IMutation>;');
      expect(definitions).toContain('mutations: IMutation[];');
    });
  });
});
