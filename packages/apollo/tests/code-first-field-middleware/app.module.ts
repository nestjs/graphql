import {
  applyDecorators,
  CanActivate,
  DynamicModule,
  Injectable,
  Module,
  UseGuards,
} from '@nestjs/common';
import {
  Field,
  FieldMiddleware,
  GraphQLModule,
  InterfaceType,
  ObjectType,
  Parent,
  PartialType,
  Query,
  ResolveField,
  Resolver,
  UseFieldMiddleware,
} from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '../../lib/index.js';

export const executionLog: string[] = [];

/**
 * Wraps the resolved value with the middleware name, so the response shows
 * the order in which middleware ran (outermost first).
 */
export const wrap =
  (name: string): FieldMiddleware =>
  async (_ctx, next) =>
    `${name}(${await next()})`;

const logged =
  (name: string): FieldMiddleware =>
  async (_ctx, next) => {
    executionLog.push(name);
    return next();
  };

@Injectable()
class LoggingGuard implements CanActivate {
  canActivate(): boolean {
    executionLog.push('guard');
    return true;
  }
}

function ComposedField() {
  return applyDecorators(Field(), UseFieldMiddleware(wrap('composed')));
}

@ObjectType()
export class Item {
  @UseFieldMiddleware(wrap('above'))
  @Field()
  above: string;

  @Field()
  @UseFieldMiddleware(wrap('below'))
  below: string;

  @Field({ middleware: [wrap('option')] })
  @UseFieldMiddleware(wrap('first'), wrap('second'))
  combined: string;

  @UseFieldMiddleware(wrap('upper'))
  @UseFieldMiddleware(wrap('lower'))
  @Field()
  stacked: string;

  @ComposedField()
  composed: string;

  // Also resolved by "ItemResolver.overridden()".
  @Field({ middleware: [wrap('option')] })
  @UseFieldMiddleware(wrap('decorator'))
  overridden: string;

  @Field()
  plain: string;
}

@ObjectType()
export class PartialItem extends PartialType(Item, ObjectType) {}

@InterfaceType()
export abstract class BaseItem {
  @Field({ middleware: [wrap('base')] })
  owner: string;
}

// An interface that reaches `BaseItem` through `extends` (like `IRecipe`).
@InterfaceType()
export abstract class INamedItem extends BaseItem {
  @Field()
  name: string;
}

@ObjectType({ implements: () => INamedItem })
export class NamedItem extends INamedItem {}

const item = (): Item => ({
  above: 'value',
  below: 'value',
  combined: 'value',
  stacked: 'value',
  composed: 'value',
  overridden: 'value',
  plain: 'value',
});

@InterfaceType()
export abstract class Document {
  @Field({ middleware: [wrap('document')] })
  owner: string;
}

@ObjectType({ implements: () => [Document] })
export class Payslip implements Document {
  @Field({ middleware: [wrap('payslip')] })
  owner: string;
}

@ObjectType({ implements: () => [Document] })
export class Memo implements Document {
  owner: string;
}

// An interface that adds middleware to a field it inherits from `Document`.
@InterfaceType({ implements: () => [Document] })
export abstract class SignedDocument extends Document {
  @UseFieldMiddleware(wrap('signed'))
  declare owner: string;
}

// Implements `SignedDocument` without extending it.
@ObjectType({ implements: () => [SignedDocument, Document] })
export class Contract implements SignedDocument {
  owner: string;
}

@ObjectType()
export class Author {
  @Field()
  email: string;

  @Field()
  phone: string;
}

// Adds middleware to the inherited fields, one of which is served by a field
// resolver of the parent type.
@ObjectType()
export class Editor extends Author {
  @UseFieldMiddleware(wrap('editor'))
  declare email: string;

  @UseFieldMiddleware(wrap('editor'))
  declare phone: string;
}

@Resolver(() => Author)
export class AuthorResolver {
  @Query(() => Author)
  author(): Author {
    return { email: 'value', phone: 'value' };
  }

  @Query(() => Editor)
  editor(): Editor {
    return { email: 'value', phone: 'value' };
  }

  @ResolveField(() => String)
  email(@Parent() author: Author): string {
    return author.email;
  }
}

@Resolver(() => Document)
export class DocumentResolver {
  @Query(() => Payslip)
  payslip(): Payslip {
    return { owner: 'value' };
  }

  @Query(() => Memo)
  memo(): Memo {
    return { owner: 'value' };
  }

  @Query(() => Contract)
  contract(): Contract {
    return { owner: 'value' };
  }

  @ResolveField(() => String)
  @UseFieldMiddleware(wrap('resolver'))
  owner(@Parent() parent: Document): string {
    return parent.owner;
  }
}

@Resolver(() => Item)
export class ItemResolver {
  @Query(() => Item)
  item(): Item {
    return item();
  }

  @Query(() => PartialItem)
  partialItem(): PartialItem {
    return item();
  }

  @Query(() => NamedItem)
  namedItem(): NamedItem {
    return { owner: 'value', name: 'value' };
  }

  @UseFieldMiddleware(wrap('above'))
  @ResolveField(() => String)
  resolvedAbove(@Parent() parent: Item): string {
    return 'value';
  }

  @ResolveField(() => String)
  @UseFieldMiddleware(wrap('below'))
  resolvedBelow(@Parent() parent: Item): string {
    return 'value';
  }

  @ResolveField(() => String, { middleware: [wrap('option')] })
  @UseFieldMiddleware(wrap('first'), wrap('second'))
  resolvedCombined(@Parent() parent: Item): string {
    return 'value';
  }

  // No parameters, no guards and no option middleware: without the decorator,
  // this field would be served by the fast field resolver path.
  @ResolveField(() => String)
  @UseFieldMiddleware(wrap('fast'))
  resolvedFast(): string {
    return 'value';
  }

  // Overrides a model field that declares its own middleware.
  @ResolveField()
  @UseFieldMiddleware(wrap('resolver'))
  overridden(@Parent() parent: Item): string {
    return parent.overridden;
  }

  @ResolveField(() => String)
  @UseGuards(LoggingGuard)
  @UseFieldMiddleware(logged('middleware'))
  resolvedGuarded(@Parent() parent: Item): string {
    executionLog.push('resolver');
    return 'value';
  }
}

export interface FieldMiddlewareAppOptions {
  globalMiddleware?: boolean;
  fieldResolverEnhancers?: ApolloDriverConfig['fieldResolverEnhancers'];
}

@Module({})
export class FieldMiddlewareAppModule {
  static forRoot(options: FieldMiddlewareAppOptions = {}): DynamicModule {
    return {
      module: FieldMiddlewareAppModule,
      imports: [
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          autoSchemaFile: true,
          fieldResolverEnhancers: options.fieldResolverEnhancers,
          buildSchemaOptions: options.globalMiddleware
            ? { fieldMiddleware: [wrap('global')] }
            : undefined,
        }),
      ],
      providers: [ItemResolver, DocumentResolver, AuthorResolver, LoggingGuard],
    };
  }
}
