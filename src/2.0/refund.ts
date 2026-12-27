// Reads, creates and voids refunds: money that is paid back for a credit note, an overpayment or a
// prepayment.
// Written from https://developer.xero.com/documentation/api/accounting/payments ("refund AR or AP
// credit notes, refund spend or receive overpayments, or refund spend or receive prepayments";
// "Provide only one identifier object"; "Payments cannot be modified, only created and deleted").
// UK demo company, 2026-12-27: a filter takes the three types of one side joined with OR, and a
// deleted refund is given back to what is left of the credit.
// The create reads what it pays back first (refund-checks.ts).

import { Refund, VendorRefund } from '@billfold/server';
import type { CreateOptions, RemoteId } from '@billfold/server';
import { createError, err } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { unlessSentBefore } from './create-key';
import type { Creating } from './create-key';
import type { Body } from './map/body';
import { paymentBody } from './map/payment-body';
import type { RefundWrite } from './map/payment-body';
import { RefundSource, refundFrom, refundTypes } from './map/refund';
import type { RefundSide } from './map/refund';
import { sent } from './payment';
import { Pagination, listOf, readById } from './reads';
import type { Listed } from './reads';
import { checkLeft, creditOf } from './refund-checks';

/** One kind of refund, and how the answers about it are read. */
interface Refunding<R> {
  /** The unified type, which names the operations. */
  readonly object: string;
  readonly side: RefundSide<R>;
  readonly schema: z.ZodType<Listed<R>>;
}

const schemaOf = <R>(side: RefundSide<R>): z.ZodType<Listed<R>> =>
  z
    .object({ Payments: z.array(RefundSource), pagination: Pagination })
    .transform(({ Payments: found, pagination }) => ({
      records: found.map(source => refundFrom(source, side)),
      pageCount: pagination?.pageCount,
    }));

const getOne = async <R>(
  ctx: CallContext,
  { object, schema }: Refunding<R>,
  id: string,
): Promise<Result<R>> =>
  await readById(ctx, ['Payments', id], { operation: `${object}.get`, schema });

/** The body of a new refund, once what it pays back was read and fits. */
async function checkedBody(
  ctx: CallContext,
  prefix: RefundSide<never>['prefix'],
  {
    input,
    creating,
  }: { readonly input: RefundWrite; readonly creating: Creating },
): Promise<Result<Body>> {
  // Core lets through exactly one allocation.
  const [allocation] = input.allocations;
  if (allocation === undefined) {
    return err(createError('internal'));
  }
  const credit = creditOf(allocation);
  if (!credit.ok) {
    return credit;
  }
  const body = paymentBody(input, credit.value.target);
  if (!body.ok) {
    return body;
  }
  const of = { credit: credit.value, input };
  const checked = await checkLeft(ctx, [creating.operation, prefix], of);
  const allowed = await unlessSentBefore(ctx, creating, checked);
  return allowed.ok ? body : allowed;
}

async function created<R>(
  ctx: CallContext,
  { object, side, schema }: Refunding<R>,
  { input, key }: { readonly input: RefundWrite } & CreateOptions,
): Promise<Result<R>> {
  const creating = { path: 'Payments', operation: `${object}.create`, key };
  const body = await checkedBody(ctx, side.prefix, { input, creating });
  return body.ok
    ? await sent(ctx, schema, {
        ...creating,
        method: 'PUT',
        body: { Payments: [body.value] },
      })
    : body;
}

async function voided<R>(
  ctx: CallContext,
  refunding: Refunding<R>,
  id: RemoteId,
): Promise<Result<R>> {
  const there = await getOne(ctx, refunding, id);
  return there.ok
    ? await sent(ctx, refunding.schema, {
        method: 'POST',
        path: `Payments/${id}`,
        operation: `${refunding.object}.void`,
        body: { Status: 'DELETED' },
      })
    : there;
}

function handlerOf<R extends { readonly status: string }>(
  object: string,
  side: RefundSide<R>,
) {
  const refunding = { object, side, schema: schemaOf(side) };
  const types = refundTypes(side).map(type => `PaymentType=="${type}"`);
  const writers: Required<
    Pick<ObjectHandler<R, RefundWrite, never>, 'create' | 'void'>
  > = {
    create: async (ctx, input, options) =>
      await created(ctx, refunding, { input, ...options }),
    void: async (ctx, id) => await voided(ctx, refunding, id),
  };
  return {
    list: listOf({
      path: 'Payments',
      operation: `${object}.list`,
      paged: true,
      archived: false,
      changes: true,
      query: { where: types.join(' OR ') },
      schema: refunding.schema,
    }),
    get: async (ctx: CallContext, id: string) =>
      await getOne(ctx, refunding, id),
    ...writers,
  };
}

export const refunds: HandlerOf<'refund'> = handlerOf('refund', {
  prefix: 'AR',
  credit: 'credit_note',
  advance: 'payment',
  schema: Refund,
});

export const vendorRefunds: HandlerOf<'vendor_refund'> = handlerOf(
  'vendor_refund',
  {
    prefix: 'AP',
    credit: 'vendor_credit',
    advance: 'bill_payment',
    schema: VendorRefund,
  },
);
