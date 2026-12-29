import { ObjectType } from '@nestjs/graphql';

@ObjectType()
export default class InlineDefault {
  name: string;
}
