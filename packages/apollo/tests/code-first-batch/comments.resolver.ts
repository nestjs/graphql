import { Loader, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import type DataLoader from 'dataloader';
import { AuthorLoader } from './author.loader.js';
import { Author } from './models/author.js';
import { Comment } from './models/comment.js';

@Resolver(() => Comment)
export class CommentsResolver {
  @ResolveField(() => Author)
  author(
    @Parent() comment: Comment,
    @Loader(AuthorLoader) authors: DataLoader<string, Author>,
  ): Promise<Author> {
    return authors.load(comment.authorId);
  }
}
