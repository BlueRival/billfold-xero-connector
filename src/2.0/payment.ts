// Reads, creates and voids payments of invoices and bills.
// Written from https://developer.xero.com/documentation/api/accounting/payments. Payments are read
// with page ("100 ... will be returned per call as the default when the page parameter is used")
// and filtered by PaymentType, one of the "optimised" filters.
// Writes: PUT Payments creates one; "Payments cannot be modified, only created and deleted", and
// a delete is a POST to the payment with Status DELETED. A deleted payment is still listed, as
// void, so the delete is the unified void.
// Xero takes the contact and the currency of a payment from the document it pays, so the create
// reads the document first and refuses, before anything is sent, a document of the other kind,
// another contact, another currency, or an amount over what the document still owes.
// Sandbox, 2026-12-20: a payment with no Account is a validation error; a Reference of 4000
// characters is kept whole and one of 4001 refused; an amount over the outstanding amount is a
// validation error; deleting a deleted payment is a validation error.

import { BillPayment, Payment } from 'billfold';
import type { BillfoldError, RemoteId } from 'billfold';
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
import { LEFT_OUT, moneyIn } from './map/common';
import type { Body } from './map/document-body';
import { PaymentSource, paymentFrom } from './map/payment';
import type { Kind } from './map/payment';
import { paymentBody } from './map/payment-body';
import type { PaymentWrite } from './map/payment-body';
import { Pagination, listOf, readById, recordOf } from './reads';
import type { Listed } from './reads';
import { writeOf } from './request';

type Issue = NonNullable<BillfoldError['issues']>[number];

/** The Type of the document that each kind of payment pays. */
const DOCUMENT_TYPES = { invoice: 'ACCREC', bill: 'ACCPAY' } as const;

/** What a payment is checked against, of the document it pays. */
const Owing = z.object({
  Type: z.string(),
  Contact: z.object({ ContactID: z.string() }),
  CurrencyCode: z.string(),
  AmountDue: z.number(),
});
type Owing = z.infer<typeof Owing>;

const OTHER_CONTACT = 'This is not the contact of the document.';
const OTHER_CURRENCY = 'This is not the currency of the document.';
const OVER = 'This is more than the document still owes.';
const DOCUMENT_ID = 'allocations.0.documentId';

const refused = (
  reason: 'other' | 'over_allocated',
  issues: readonly Issue[],
) => err(createError('rejected', { reason, issues }));

/** Why the payment cannot pay the document, when it cannot. */
function problemsOf(input: PaymentWrite, owing: Owing): Result<void> {
  const issues = [
    ...(owing.Contact.ContactID === input.contactId
      ? []
      : [{ path: 'contactId', message: OTHER_CONTACT }]),
    ...(owing.CurrencyCode === input.currency
      ? []
      : [{ path: 'currency', message: OTHER_CURRENCY }]),
  ];
  if (issues.length > 0) {
    return refused('other', issues);
  }
  // An amount due that cannot be exact is NaN, which no amount is over, and Xero decides.
  const due = moneyIn(input.currency)(owing.AmountDue);
  return due !== undefined && input.amount > due
    ? refused('over_allocated', [
        { path: 'allocations.0.amount', message: OVER },
      ])
    : ok(undefined);
}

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
  const owing: z.ZodType<Listed<Owing>> = z
    .object({ Invoices: z.array(Owing) })
    .transform(({ Invoices: found }) => ({
      records: found.map(source =>
        source.Type === DOCUMENT_TYPES[kind.document] ? source : LEFT_OUT,
      ),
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

  /** The document the payment pays, or a refusal when there is none of its kind. */
  const documentOf = async (
    ctx: CallContext,
    documentId: string,
  ): Promise<Result<Owing>> => {
    const found = await readById(ctx, ['Invoices', documentId], {
      operation: `${object}.create`,
      schema: owing,
    });
    if (found.ok || found.error.code !== 'not_found') {
      return found;
    }
    const message = `No ${kind.document} has this id.`;
    return refused('other', [{ path: DOCUMENT_ID, message }]);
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
      const there = await documentOf(ctx, allocation.documentId);
      const problems = there.ok ? problemsOf(input, there.value) : there;
      if (!problems.ok) {
        return problems;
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
