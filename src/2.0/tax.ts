// Reads and writes tax rates. The endpoint answers archived rates without being asked.
// Written from https://developer.xero.com/documentation/api/accounting/taxrates

import type { HandlerOf } from '@billfold/server/connector';
import { TaxRates } from './map/tax-rate';
import { listOf, readOne } from './reads';
import { taxRateWrites } from './tax-writes';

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
  ...taxRateWrites,
};
