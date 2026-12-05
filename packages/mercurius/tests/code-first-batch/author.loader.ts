import { Injectable } from '@nestjs/common';
import { BatchLoader } from '@nestjs/graphql';
import { BlogService } from './blog.service.js';
import { Author } from './models/author.js';

/**
 * Shared by every field that injects it with `@Loader()`: `Post.writer` and
 * `Comment.author` load their authors through one batch and one cache.
 */
@Injectable()
export class AuthorLoader implements BatchLoader<string, Author> {
  constructor(private readonly blogService: BlogService) {}

  batch(ids: string[]): Map<string, Author> {
    this.blogService.recordBatchCall({
      method: 'authorLoader',
      size: ids.length,
    });

    const authors = this.blogService.findAuthorsByIds(ids);
    return new Map(authors.map((author) => [author.id, author]));
  }
}
