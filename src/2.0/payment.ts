// Reads payments of invoices and bills.
// Written from https://developer.xero.com/documentation/api/accounting/payments. Payments are read
// with page ("100 ... will be returned per call as the default when the page parameter is used")
// and filtered by PaymentType, one of the "optimised" filters.

import { BillPayment, Payment } from 'billfold';
import type { HandlerOf } from 'billfold/connector';
import { z } from 'zod';
import { PaymentSource, paymentFrom } from './map/payment';
import type { Kind } from './map/payment';
import { Pagination, listOf, readById } from './reads';
import type { Listed } from './reads';

function handlerOf<R extends { readonly status: string }>(
  object: string,
  kind: Kind<R>,
) {
  const schema: z.ZodType<Listed<R>> = z
    .object({ Payments: z.array(PaymentSource), pagination: Pagination })
    .transform(({ Payments: found, pagination }) => ({
      records: found.map(source => paymentFrom(source, kind)),
      pageCount: pagination?.pageCount,
    }));
  return {
    list: listOf({
      path: 'Payments',
      operation: `${object}.list`,
      schema,
      paged: true,
      archived: false,
      changes: true,
      query: { where: `PaymentType=="${kind.type}"` },
    }),
    get: async (ctx: Parameters<typeof readById>[0], id: string) =>
      await readById(ctx, ['Payments', id], {
        operation: `${object}.get`,
        schema,
      }),
  };
}

export const payments: HandlerOf<'payment'> = handlerOf('payment', {
  type: 'ACCRECPAYMENT',
  document: 'invoice',
  schema: Payment,
});

export const billPayments: HandlerOf<'bill_payment'> = handlerOf(
  'bill_payment',
  { type: 'ACCPAYPAYMENT', document: 'bill', schema: BillPayment },
);
