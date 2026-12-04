import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver } from '../../lib/drivers/index.js';
import { ApolloDriverConfig } from '../../lib/index.js';
import { AuthorLoader } from './author.loader.js';
import { AuthorsResolver } from './authors.resolver.js';
import { BlogService } from './blog.service.js';
import { CommentsResolver } from './comments.resolver.js';
import { PostsResolver } from './posts.resolver.js';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      includeStacktraceInErrorResponses: false,
    }),
  ],
  providers: [
    BlogService,
    AuthorLoader,
    PostsResolver,
    CommentsResolver,
    AuthorsResolver,
  ],
})
export class ApplicationModule {}
