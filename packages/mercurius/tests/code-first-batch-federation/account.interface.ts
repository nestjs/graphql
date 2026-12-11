import { Field, ID, InterfaceType } from '@nestjs/graphql';

/**
 * Its type is resolved asynchronously: Mercurius then calls the reference
 * resolver of the concrete type from a promise callback.
 */
@InterfaceType({ resolveType: async () => 'User' })
export abstract class Account {
  @Field(() => ID)
  id: string;
}
