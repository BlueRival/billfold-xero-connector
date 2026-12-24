// Reads tax rates.
// Written from https://developer.xero.com/documentation/api/accounting/taxrates
// A tax rate is named by its TaxType ("You can specify an individual Tax Rate by appending a valid
// Tax Type to the endpoint URL path, i.e. GET .../TaxRates/INPUT2"), so TaxType is its id and its
// code. EffectiveRate is the rate in effect. A rate that applies to revenue applies to sales, one
// that applies to expenses applies to purchases. Tax rates have no times, and the endpoint answers
// archived rates without being asked.

import { TaxRate as UnifiedTaxRate } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, decimal, present, statusOf } from './map/common';
import type { Mapped } from './map/common';
import { listOf, readOne } from './reads';
import type { Listed } from './reads';

const TaxRate = z.object({
  Name: z.string(),
  TaxType: z.string(),
  Status: z.string(),
  EffectiveRate: z.number(),
  CanApplyToRevenue: z.boolean().optional(),
  CanApplyToExpenses: z.boolean().optional(),
});
type TaxRate = z.infer<typeof TaxRate>;

/** The unified tax rate, left out when its status has no unified equivalent. */
export function taxRateFrom(rate: TaxRate): Mapped<UnifiedTaxRate> {
  const status = statusOf(rate.Status);
  if (status === undefined) {
    return LEFT_OUT;
  }
  return UnifiedTaxRate.safeParse(
    present({
      id: rate.TaxType,
      status,
      name: rate.Name,
      code: rate.TaxType,
      ratePercent: decimal(rate.EffectiveRate),
      appliesTo: [
        ...(rate.CanApplyToRevenue === true ? ['sales'] : []),
        ...(rate.CanApplyToExpenses === true ? ['purchases'] : []),
      ],
    }),
  ).data;
}

const TaxRates: z.ZodType<Listed<UnifiedTaxRate>> = z
  .object({ TaxRates: z.array(TaxRate) })
  .transform(({ TaxRates: found }) => ({ records: found.map(taxRateFrom) }));

export const taxRates: HandlerOf<'tax_rate'> = {
  list: listOf({
    path: 'TaxRates',
    operation: 'tax_rate.list',
    schema: TaxRates,
    paged: false,
    archived: false,
    changes: false,
  }),
  get: async (ctx, id) =>
    await readOne(ctx, `TaxRates/${encodeURIComponent(id)}`, {
      operation: 'tax_rate.get',
      schema: TaxRates,
    }),
};
