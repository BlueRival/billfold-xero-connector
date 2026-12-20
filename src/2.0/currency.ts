// The base currency of the organisation.
// Written from https://developer.xero.com/documentation/api/accounting/organisation (BaseCurrency).

import { CurrencyCode } from 'billfold';
import { createError, err, ok } from 'billfold/connector';
import type { CallContext, Result } from 'billfold/connector';
import { z } from 'zod';
import { classify } from './classify';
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
  const found = await ctx.http.json(request, BaseCurrency, classify);
  if (!found.ok) {
    return found;
  }
  const currency = found.value.value;
  return currency.success
    ? ok(currency.data)
    : err(createError('response_invalid'));
}
