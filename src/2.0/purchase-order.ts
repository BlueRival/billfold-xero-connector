// Reads, creates, changes and deletes purchase orders.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/purchaseorders
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: PurchaseOrder
// Demo company, 2026-12-28:
// - An element left out of a change keeps its value, and a change of a billed order is taken.
// - AUTHORISED and BILLED follow each other both ways, and either follows DRAFT or SUBMITTED. No
//   order goes back to DRAFT ("PurchaseOrder status change is invalid").
// - A posted order needs a description on each line, and every order a quantity and a unit price.
// - Any order can be deleted. It keeps the status DELETED, and there is no void.
// A billed order is `closed`: Xero has no other end of an order that is kept. Xero has two dates for
// the goods; the one read and written is DeliveryDate, which its own screens show.

import type {
  HandlerOf,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import type {
  PurchaseOrderCreate,
  PurchaseOrderStatus,
  PurchaseOrderUpdate,
} from '@billfold/server';
import { PurchaseOrder as UnifiedOrder } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import { z } from 'zod';
import { deletedOf } from './deleted';
import { QUERY, bodyOf, changed, deleted, mappedFrom, sent } from './document';
import type { DocumentKind } from './document';
import type { Body } from './map/body';
import { PurchaseOrder } from './map/document';
import type { Source } from './map/document';
import { Pagination } from './reads';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';

const Orders: z.ZodType<Sources<Source>> = z
  .object({ PurchaseOrders: z.array(PurchaseOrder), pagination: Pagination })
  .transform(({ PurchaseOrders: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

// A DELETED order has no unified equivalent.
const STATUSES: Readonly<Record<string, PurchaseOrderStatus>> = {
  DRAFT: 'draft',
  SUBMITTED: 'awaiting_approval',
  AUTHORISED: 'open',
  BILLED: 'closed',
};

const KIND: DocumentKind<UnifiedOrder> = {
  object: 'purchase_order',
  path: 'PurchaseOrders',
  numberName: 'PurchaseOrderNumber',
  type: 'PURCHASEORDER',
  answer: Orders,
  schema: UnifiedOrder,
  statuses: STATUSES,
};

const readers = readersOf({
  object: KIND.object,
  path: KIND.path,
  query: QUERY,
  listQuery: {},
  answer: KIND.answer,
  mapAll: async (ctx, sources) => await mappedFrom(ctx, KIND, sources),
});
const STORED = { kind: KIND, get: readers.get };

const WRITTEN = { open: 'AUTHORISED', closed: 'BILLED' } as const;

/** The Status of a change. Posting an order that is posted already leaves it as it is. */
function statusTo(
  { post, status }: PurchaseOrderUpdate,
  there: UnifiedOrder,
): Body {
  if (status !== undefined) {
    return { Status: WRITTEN[status] };
  }
  if (
    post === undefined ||
    (post && ['open', 'closed'].includes(there.status))
  ) {
    return {};
  }
  return { Status: post ? 'AUTHORISED' : 'DRAFT' };
}

type Handler = ObjectHandler<
  UnifiedOrder,
  PurchaseOrderCreate,
  PurchaseOrderUpdate
>;

const create: Handler['create'] = async (ctx, input, options) => {
  const { currency, taxMode } = input;
  const body = await bodyOf(ctx, KIND, [input, currency, taxMode]);
  return body.ok
    ? await sent(ctx, KIND, { body: body.value, ...options })
    : body;
};

const update: Handler['update'] = async (ctx, id, changes) => {
  const { post: _post, status: _status, ...fields } = changes;
  const make = async (there: UnifiedOrder): Promise<Result<Body>> => {
    const body = await bodyOf(ctx, KIND, [
      fields,
      changes.currency ?? there.currency,
      changes.taxMode ?? there.taxMode,
    ]);
    return body.ok ? ok({ ...body.value, ...statusTo(changes, there) }) : body;
  };
  return await changed(ctx, STORED, [id, make]);
};

export const purchaseOrders: HandlerOf<'purchase_order'> = {
  ...readers,
  create,
  update,
  delete: async (ctx, id) => await deleted(ctx, STORED, id),
  listDeleted: deletedOf({
    object: KIND.object,
    path: KIND.path,
    byStatus: true,
  }),
};
