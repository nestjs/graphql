import { ObjectType } from '@nestjs/graphql';
import InlineDefault from './default.model';

@ObjectType()
export class Inline {
  owner: InlineDefault;
}

@ObjectType()
class Listed {
  name: string;
}

@ObjectType()
class Renamed {
  name: string;
}

@ObjectType()
class Default {
  name: string;
}

@ObjectType()
class Internal {
  name: string;
}

export { Listed, Renamed as Public };
export default Default;
