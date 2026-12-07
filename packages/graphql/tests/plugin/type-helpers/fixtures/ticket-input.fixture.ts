import { Field, InputType } from '../../../../lib/decorators/index.js';

export enum TicketStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

@InputType()
export class TicketInput {
  @Field()
  title: string;

  @Field({ nullable: true })
  status?: string;
}

@InputType()
export class StrictTicketInput extends TicketInput {
  // Redeclared without "@Field()": only the plugin metadata describes it.
  declare status: TicketStatus;
}

@InputType()
export class TicketStatusInput {
  // Declared without "@Field()": only the plugin metadata describes it.
  status: string;
}
