import 'reflect-metadata';
import { ObjectType, Resolver, ResolveField, Field } from '../../lib/index.js';
import { RESOLVER_NAME_METADATA } from '../../lib/graphql.constants.js';
import { Test } from '@nestjs/testing';
import { GraphQLObjectType } from 'graphql';
import {
  Args,
  Extensions,
  GraphQLSchemaBuilderModule,
  GraphQLSchemaFactory,
  Int,
  Query,
  ResolveFieldOptions,
  TypeMetadataStorage,
} from '../../lib/index.js';

/**
 * The schema field name is derived from the decorator options, while the
 * resolver map is keyed off `RESOLVER_NAME_METADATA`. Both have to agree,
 * otherwise the field is exposed without a resolver attached to it.
 */
describe('@ResolveField decorator', () => {
  @ObjectType()
  class Author {
    @Field(() => String)
    firstName!: string;
  }

  it('should propagate "name" given as the only argument', () => {
    @Resolver(() => Author)
    class AuthorResolver {
      @ResolveField({ name: 'posts' })
      getPosts() {
        return [];
      }
    }

    expect(
      Reflect.getMetadata(
        RESOLVER_NAME_METADATA,
        AuthorResolver.prototype.getPosts,
      ),
    ).toEqual('posts');
  });

  it('should propagate "name" given alongside a type function', () => {
    @Resolver(() => Author)
    class AuthorResolver {
      @ResolveField(() => [String], { name: 'posts' })
      getPosts() {
        return [];
      }
    }

    expect(
      Reflect.getMetadata(
        RESOLVER_NAME_METADATA,
        AuthorResolver.prototype.getPosts,
      ),
    ).toEqual('posts');
  });

  it('should fall back to the method name when no "name" is given', () => {
    @Resolver(() => Author)
    class AuthorResolver {
      @ResolveField(() => [String])
      posts() {
        return [];
      }
    }

    expect(
      Reflect.getMetadata(
        RESOLVER_NAME_METADATA,
        AuthorResolver.prototype.posts,
      ),
    ).toBeUndefined();
  });

  describe('when a name is given along with the "name" option', () => {
    @ObjectType()
    class Employee {
      @Field(() => String)
      salary!: string;

      @Field(() => String)
      bonus!: string;
    }

    const forwardedOptions: ResolveFieldOptions = {
      name: undefined,
      nullable: true,
    };

    @Resolver(() => Employee)
    class EmployeeResolver {
      @Query(() => Employee)
      employee() {
        return {};
      }

      @Extensions({ role: 'admin' })
      @ResolveField('salary', () => String, forwardedOptions)
      getSalary(@Args('year', { type: () => Int }) year: number) {
        return String(year);
      }

      @Extensions({ role: 'admin' })
      @ResolveField('bonus', () => String, { name: 'bonusMasked' })
      getBonus(@Args('year', { type: () => Int }) year: number) {
        return String(year);
      }
    }

    let fields: ReturnType<GraphQLObjectType['getFields']>;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [GraphQLSchemaBuilderModule],
      }).compile();
      const schema = await moduleRef
        .get(GraphQLSchemaFactory)
        .create([EmployeeResolver], { skipCheck: true });

      fields = (schema.getType('Employee') as GraphQLObjectType).getFields();
    });

    afterAll(() => {
      TypeMetadataStorage.clear();
    });

    it('should bind the handler by the name argument', () => {
      expect(
        Reflect.getMetadata(
          RESOLVER_NAME_METADATA,
          EmployeeResolver.prototype.getSalary,
        ),
      ).toEqual('salary');
      expect(
        Reflect.getMetadata(
          RESOLVER_NAME_METADATA,
          EmployeeResolver.prototype.getBonus,
        ),
      ).toEqual('bonus');
    });

    it('should generate the schema field under the name the handler is bound by', () => {
      expect(Object.keys(fields)).toEqual(['salary', 'bonus']);

      for (const name of ['salary', 'bonus']) {
        expect(
          fields[name].args.map((arg) => `${arg.name}: ${arg.type}`),
        ).toEqual(['year: Int!']);
        expect(fields[name].extensions).toEqual(
          expect.objectContaining({ role: 'admin' }),
        );
      }
    });
  });
});
