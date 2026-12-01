import {
  Field,
  FieldMiddleware,
  IntersectionType,
  ObjectType,
  OmitType,
  PartialType,
  PickType,
  UseFieldMiddleware,
} from '../../lib/index.js';
import { getUseFieldMiddleware } from '../../lib/decorators/use-field-middleware.decorator.js';
import { MetadataLoader } from '../../lib/plugin/metadata-loader.js';

const parentMiddleware: FieldMiddleware = (_, next) => next();
const childMiddleware: FieldMiddleware = (_, next) => next();
const otherMiddleware: FieldMiddleware = (_, next) => next();

@ObjectType()
class Employee {
  @Field()
  @UseFieldMiddleware(parentMiddleware)
  salary: string;

  @Field()
  name: string;
}

// Re-decorates an inherited member without redeclaring "@Field()"
@ObjectType()
class RestrictedEmployee extends Employee {
  @UseFieldMiddleware(childMiddleware)
  declare salary: string;
}

@ObjectType()
class Badge {
  @Field()
  @UseFieldMiddleware(otherMiddleware)
  salary: string;
}

describe('Mapped types and @UseFieldMiddleware() on inherited members', () => {
  it.each([
    ['PickType', () => PickType(RestrictedEmployee, ['salary'] as const)],
    ['OmitType', () => OmitType(RestrictedEmployee, ['name'] as const)],
    ['PartialType', () => PartialType(RestrictedEmployee)],
  ])(
    '%s should keep the middleware of the class it is built from',
    (_, createType) => {
      expect(getUseFieldMiddleware(createType().prototype, 'salary')).toEqual([
        parentMiddleware,
        childMiddleware,
      ]);
    },
  );

  it('IntersectionType should keep the middleware of both classes', () => {
    const type = IntersectionType(RestrictedEmployee, Badge);
    expect(getUseFieldMiddleware(type.prototype, 'salary')).toEqual([
      parentMiddleware,
      childMiddleware,
      otherMiddleware,
    ]);
  });

  it('should not change mapped types of the declaring class itself', () => {
    expect(
      getUseFieldMiddleware(
        PickType(Employee, ['salary'] as const).prototype,
        'salary',
      ),
    ).toEqual([parentMiddleware]);
  });

  describe('when the fields are declared by the CLI plugin metadata', () => {
    // No "@Field()": the field is known once the metadata is loaded
    @ObjectType()
    class Payslip {
      @UseFieldMiddleware(parentMiddleware)
      salary: string;

      name: string;
    }

    @ObjectType()
    class Bonus {
      @UseFieldMiddleware(otherMiddleware)
      amount: string;
    }

    @ObjectType()
    class PickedPayslip extends PickType(Payslip, ['salary'] as const) {
      @UseFieldMiddleware(childMiddleware)
      declare salary: string;
    }
    @ObjectType()
    class OmittedPayslip extends OmitType(Payslip, ['name'] as const) {
      @UseFieldMiddleware(childMiddleware)
      declare salary: string;
    }
    @ObjectType()
    class PartialPayslip extends PartialType(Payslip) {
      @UseFieldMiddleware(childMiddleware)
      declare salary: string;
    }
    @ObjectType()
    class PayslipWithBonus extends IntersectionType(Payslip, Bonus) {
      @UseFieldMiddleware(childMiddleware)
      declare salary: string;

      @UseFieldMiddleware(childMiddleware)
      declare amount: string;
    }
    // A mapped type built from a subclass of a mapped type
    @ObjectType()
    class NestedPayslip extends PickType(PickedPayslip, ['salary'] as const) {}

    beforeAll(async () => {
      await new MetadataLoader().load({
        '@nestjs/graphql': {
          models: [
            [
              Promise.resolve({ Payslip, Bonus }),
              {
                Payslip: {
                  salary: { type: () => String },
                  name: { type: () => String },
                },
                Bonus: { amount: { type: () => String } },
              },
            ],
          ],
        },
      });
    });

    it.each([
      ['PickType', PickedPayslip],
      ['OmitType', OmittedPayslip],
      ['PartialType', PartialPayslip],
      ['IntersectionType', PayslipWithBonus],
      ['a nested mapped type', NestedPayslip],
    ])(
      'a subclass of %s should extend the middleware of the source field',
      (_, type) => {
        expect(getUseFieldMiddleware(type.prototype, 'salary')).toEqual([
          parentMiddleware,
          childMiddleware,
        ]);
      },
    );

    it('a subclass of IntersectionType should extend the middleware of the second class', () => {
      expect(
        getUseFieldMiddleware(PayslipWithBonus.prototype, 'amount'),
      ).toEqual([otherMiddleware, childMiddleware]);
    });
  });
});
