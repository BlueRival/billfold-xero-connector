// The base currency of the organisation.
// Written from https://developer.xero.com/documentation/api/accounting/organisation (BaseCurrency).

import { CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { readOf } from './request';

const BaseCurrency = z
  .object({ Organisations: z.array(z.object({ BaseCurrency: z.string() })) })
  .transform(({ Organisations }) =>
    CurrencyCode.safeParse(Organisations[0]?.BaseCurrency),
  );

/** The base currency of the organisation, read for the operation named. */
export async function currencyOf(
  ctx: CallContext,
  operation: string,
): Promise<Result<CurrencyCode>> {
  const request = readOf(ctx, { path: 'Organisation', operation });
  const found = await ctx.http.json(request, BaseCurrency);
  if (!found.ok) {
    return found;
  }
  const currency = found.value.value;
  return currency.success
    ? ok(currency.data)
    : err(createError('response_invalid'));
}
