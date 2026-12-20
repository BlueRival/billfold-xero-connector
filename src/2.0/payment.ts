// Reads, creates and voids payments of invoices and bills.
// Written from https://developer.xero.com/documentation/api/accounting/payments. Payments are read
// with page ("100 ... will be returned per call as the default when the page parameter is used")
// and filtered by PaymentType, one of the "optimised" filters.
// Writes: PUT Payments creates one; "Payments cannot be modified, only created and deleted", and
// a delete is a POST to the payment with Status DELETED. A deleted payment is still listed, as
// void, so the delete is the unified void.
// The create checks the document it pays first (owed-checks.ts).
// Sandbox, 2026-12-20: a payment with no Account is a validation error; a Reference of 4000
// characters is kept whole and one of 4001 refused; an amount over the outstanding amount is a
// validation error; deleting a deleted payment is a validation error.

import { BillPayment, Payment } from 'billfold';
import type { RemoteId } from 'billfold';
import { createError, err, ok } from 'billfold/connector';
import type {
  CallContext,
  HandlerOf,
  JsonValue,
  ObjectHandler,
  Result,
} from 'billfold/connector';
import { z } from 'zod';
import { classify } from './classify';
import type { Body } from './map/document-body';
import { PaymentSource, paymentFrom } from './map/payment';
import type { Kind } from './map/payment';
import { paymentBody } from './map/payment-body';
import type { PaymentWrite } from './map/payment-body';
import { Pagination, listOf, readById, recordOf } from './reads';
import type { Listed } from './reads';
import { checkOwed } from './owed-checks';
import { writeOf } from './request';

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
  const get = async (ctx: CallContext, id: string) =>
    await readById(ctx, ['Payments', id], {
      operation: `${object}.get`,
      schema,
    });

  /** Sends one write and maps the payment it answers. */
  const sent = async (
    ctx: CallContext,
    [method, path, operation]: readonly ['PUT' | 'POST', string, string],
    body: JsonValue,
  ): Promise<Result<R>> => {
    const request = writeOf(ctx, {
      method,
      path,
      operation,
      body,
    });
    const found = await ctx.http.json(request, schema, classify);
    return recordOf(found.ok ? ok(found.value.value) : found);
  };

  const writers: Required<
    Pick<ObjectHandler<R, PaymentWrite, never>, 'create' | 'void'>
  > = {
    create: async (ctx, input) => {
      // Core lets through exactly one allocation.
      const [allocation] = input.allocations;
      if (allocation === undefined) {
        return err(createError('internal'));
      }
      const body = paymentBody(input, allocation.documentId);
      if (!body.ok) {
        return body;
      }
      const checked = await checkOwed(ctx, [object, kind.document], input);
      if (!checked.ok) {
        return checked;
      }
      const payments: Body = { Payments: [body.value] };
      return await sent(ctx, ['PUT', 'Payments', `${object}.create`], payments);
    },
    void: async (ctx, id: RemoteId) => {
      const there = await get(ctx, id);
      if (!there.ok) {
        return there;
      }
      return await sent(ctx, ['POST', `Payments/${id}`, `${object}.void`], {
        Status: 'DELETED',
      });
    },
  };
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
    get,
    ...writers,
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
