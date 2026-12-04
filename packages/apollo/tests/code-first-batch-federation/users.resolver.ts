import {
  BatchResolveReference,
  Parent,
  Query,
  Resolver,
} from '@nestjs/graphql';
import { User } from './user.entity.js';

const users: User[] = [
  { id: 'u1', name: 'Kamil' },
  { id: 'u2', name: 'Manuel' },
];

/**
 * The ids of every batch the reference resolver was called with.
 */
export const referenceBatches: string[][] = [];

@Resolver(() => User)
export class UsersResolver {
  @Query(() => [User])
  users(): User[] {
    return users;
  }

  @BatchResolveReference({ keyBy: (reference: { id: string }) => reference.id })
  resolveReferences(
    @Parent() references: { __typename: 'User'; id: string }[],
  ): Map<string, User> {
    const ids = references.map((reference) => reference.id);
    referenceBatches.push(ids);

    return new Map(
      users
        .filter((user) => ids.includes(user.id))
        .map((user) => [user.id, user]),
    );
  }
}
