// Reads, creates and voids payments of invoices and bills.
// Written from https://developer.xero.com/documentation/api/accounting/payments. Payments are read
// with page ("100 ... will be returned per call as the default when the page parameter is used")
// and filtered by PaymentType, one of the "optimised" filters.
// Writes: PUT Payments creates one; "Payments cannot be modified, only created and deleted", and
// a delete is a POST to the payment with Status DELETED. A deleted payment is still listed, as
// void, so the delete is the unified void.
// Overpayments and prepayments are payments with their own endpoints and ids, so a list reads three
// endpoints, and their ids say which one they are read from:
// - https://developer.xero.com/documentation/api/accounting/overpayments
// - https://developer.xero.com/documentation/api/accounting/prepayments
// The accounting API makes one as a bank transaction, and does not take one away (UK demo company,
// 2026-12-26), so they are neither created nor voided here.
// The create checks the document it pays first (owed-checks.ts).
// Sandbox, 2026-12-20: a payment with no Account is a validation error; a Reference of 4000
// characters is kept whole and one of 4001 refused; an amount over the outstanding amount is a
// validation error; deleting a deleted payment is a validation error.

import { BillPayment, Payment } from '@billfold/server';
import type { CreateOptions, RemoteId } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  JsonValue,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { advanceListings, readAdvance } from './advances';
import { PaymentSource, paymentFrom } from './map/payment';
import type { Kind } from './map/payment';
import { paymentBody } from './map/payment-body';
import type { PaymentWrite } from './map/payment-body';
import { Pagination, listEach, readById, recordOf } from './reads';
import type { Listed, Listing } from './reads';
import { checkOwed } from './owed-checks';
import { unlessSentBefore } from './create-key';
import { writeOf } from './request';

const NOT_VOIDED =
  'An overpayment or a prepayment can be voided only in the accounting system.';

/** One kind of payment, and how the answers about it are read. */
interface Paying<R> {
  /** The unified type, which names the operations. */
  readonly object: string;
  readonly kind: Kind<R>;
  readonly schema: z.ZodType<Listed<R>>;
}

const schemaOf = <R>(kind: Kind<R>): z.ZodType<Listed<R>> =>
  z
    .object({ Payments: z.array(PaymentSource), pagination: Pagination })
    .transform(({ Payments: found, pagination }) => ({
      records: found.map(source => paymentFrom(source, kind)),
      pageCount: pagination?.pageCount,
    }));

const getOne = async <R>(
  ctx: CallContext,
  { object, schema }: Paying<R>,
  id: string,
): Promise<Result<R>> =>
  await readById(ctx, ['Payments', id], { operation: `${object}.get`, schema });

/** Reads a payment of any sort. The id of an overpayment or a prepayment says that it is one. */
const getAny = async <R>(
  ctx: CallContext,
  paying: Paying<R>,
  id: string,
): Promise<Result<R>> => {
  const { object, kind } = paying;
  const operation = `${object}.get`;
  const advance = await readAdvance(ctx, id, { operation, kind });
  return advance ?? (await getOne(ctx, paying, id));
};

/** Sends one write and maps the payment it answers. */
export async function sent<R>(
  ctx: CallContext,
  schema: z.ZodType<Listed<R>>,
  write: {
    readonly method: 'PUT' | 'POST';
    readonly path: string;
    readonly operation: string;
    readonly body: JsonValue;
    readonly key?: string | undefined;
  },
): Promise<Result<R>> {
  const found = await ctx.http.json(writeOf(ctx, write), schema);
  return recordOf(found.ok ? ok(found.value.value) : found);
}

async function created<R>(
  ctx: CallContext,
  { object, kind, schema }: Paying<R>,
  { input, key }: { readonly input: PaymentWrite } & CreateOptions,
): Promise<Result<R>> {
  // Core lets through exactly one allocation.
  const [allocation] = input.allocations;
  if (allocation === undefined) {
    return err(createError('internal'));
  }
  const target = { Invoice: { InvoiceID: allocation.documentId } };
  const body = paymentBody(input, target);
  if (!body.ok) {
    return body;
  }
  const creating = { path: 'Payments', operation: `${object}.create`, key };
  const checked = await checkOwed(ctx, [object, kind.document], input);
  const allowed = await unlessSentBefore(ctx, creating, checked);
  if (!allowed.ok) {
    return allowed;
  }
  return await sent(ctx, schema, {
    ...creating,
    method: 'PUT',
    body: { Payments: [body.value] },
  });
}

async function voided<R>(
  ctx: CallContext,
  paying: Paying<R>,
  id: RemoteId,
): Promise<Result<R>> {
  const there = await getAny(ctx, paying, id);
  if (!there.ok) {
    return there;
  }
  if (id.includes(':')) {
    const issues = [{ path: 'id', message: NOT_VOIDED }];
    return err(createError('rejected', { reason: 'other', issues }));
  }
  return await sent(ctx, paying.schema, {
    method: 'POST',
    path: `Payments/${id}`,
    operation: `${paying.object}.void`,
    body: { Status: 'DELETED' },
  });
}

/** Where the payments of one kind are listed: what pays a document, and what came before it. */
function listingsOf<R extends { readonly status: string }>({
  object,
  kind,
  schema,
}: Paying<R>): readonly Listing<R>[] {
  const common = {
    operation: `${object}.list`,
    paged: true,
    archived: false,
    changes: true,
  };
  const query = { where: `PaymentType=="${kind.type}"` };
  return [
    { ...common, path: 'Payments', schema, query },
    ...advanceListings(common, kind),
  ];
}

function handlerOf<R extends { readonly status: string }>(
  object: string,
  kind: Kind<R>,
) {
  const paying = { object, kind, schema: schemaOf(kind) };
  const writers: Required<
    Pick<ObjectHandler<R, PaymentWrite, never>, 'create' | 'void'>
  > = {
    create: async (ctx, input, options) =>
      await created(ctx, paying, { input, ...options }),
    void: async (ctx, id: RemoteId) => await voided(ctx, paying, id),
  };
  return {
    list: listEach(listingsOf(paying)),
    get: async (ctx: CallContext, id: string) => await getAny(ctx, paying, id),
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
