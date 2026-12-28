// Maps tax rates.
// Written from https://developer.xero.com/documentation/api/accounting/taxrates
// A tax rate is named by its TaxType ("You can specify an individual Tax Rate by appending a valid
// Tax Type to the endpoint URL path, i.e. GET .../TaxRates/INPUT2"), so TaxType is its id and its
// code. EffectiveRate is the rate in effect. A rate that applies to revenue applies to sales, one
// that applies to expenses applies to purchases. Tax rates have no times.
// Demo company, 2026-12-28: a DELETED rate is still read, by its TaxType and in the list, and no write
// brings it or an ARCHIVED one back. Old records can name either, so both are archived.

import { TaxRate as UnifiedTaxRate } from '@billfold/server';
import { z } from 'zod';
import type { Listed } from '../reads';
import { LEFT_OUT, decimal, present, statusOf } from './common';
import type { Mapped } from './common';

const Component = z.object({
  Name: z.string(),
  Rate: z.number(),
  IsCompound: z.boolean().optional(),
  IsNonRecoverable: z.boolean().optional(),
});

/** A tax rate as Xero has it. */
export const XeroTaxRate = z.object({
  Name: z.string(),
  TaxType: z.string(),
  ReportTaxType: z.string().nullish(),
  Status: z.string(),
  EffectiveRate: z.number(),
  CanApplyToRevenue: z.boolean().optional(),
  CanApplyToExpenses: z.boolean().optional(),
  TaxComponents: z.array(Component).readonly().optional(),
});
export type XeroTaxRate = z.infer<typeof XeroTaxRate>;

/** The unified tax rate, left out when its status has no unified equivalent. */
export function taxRateFrom(rate: XeroTaxRate): Mapped<UnifiedTaxRate> {
  const status = rate.Status === 'DELETED' ? 'archived' : statusOf(rate.Status);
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

export const TaxRates: z.ZodType<Listed<UnifiedTaxRate>> = z
  .object({ TaxRates: z.array(XeroTaxRate) })
  .transform(({ TaxRates: found }) => ({ records: found.map(taxRateFrom) }));
