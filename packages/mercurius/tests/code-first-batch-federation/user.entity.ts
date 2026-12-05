import { Directive, Field, ID, ObjectType } from '@nestjs/graphql';
import { Account } from './account.interface.js';

@ObjectType({ implements: () => [Account] })
@Directive('@key(fields: "id")')
export class User implements Account {
  @Field(() => ID)
  id: string;

  @Field()
  name: string;
}
