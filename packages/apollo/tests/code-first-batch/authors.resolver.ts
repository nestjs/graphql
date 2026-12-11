import { Injectable, Scope } from '@nestjs/common';
import { BatchResolveField, Int, Parent, Resolver } from '@nestjs/graphql';
import { BlogService } from './blog.service.js';
import { Author } from './models/author.js';

let instances = 0;

/**
 * A request-scoped resolver: its batch fields run on the instance of the
 * request, once per batch.
 */
@Resolver(() => Author)
@Injectable({ scope: Scope.REQUEST })
export class AuthorsResolver {
  private readonly instance = ++instances;

  constructor(private readonly blogService: BlogService) {}

  @BatchResolveField(() => Int)
  postCount(@Parent() authors: Author[]): number[] {
    this.blogService.recordBatchCall({
      method: 'postCount',
      size: authors.length,
      instance: this.instance,
    });

    return this.blogService.countPostsByAuthorIds(
      authors.map((author) => author.id),
    );
  }
}
