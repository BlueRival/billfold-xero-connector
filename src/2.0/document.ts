// Reads invoices, bills, credit notes and vendor credits.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices (where, page, pageSize,
//   If-Modified-Since, unitdp)
// - https://developer.xero.com/documentation/api/accounting/creditnotes
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: unitdp on GET /Invoices,
//   /Invoices/{InvoiceID}, /CreditNotes and /CreditNotes/{CreditNoteID}
// Each kind is read from its endpoint filtered by its Type, with unit amounts to four decimal
// places. A line's tracking option named
// only by its name gets its id from the tracking categories (tracking-options.ts).
// Writes: PUT creates; POST to the document changes it, and with Status VOIDED or DELETED voids
// or deletes it (the Invoices and CreditNotes pages, "Updating", "Voiding", "Deleting"). A
// change, void or delete reads the document first, so one that is not there, or is deleted,
// answers not_found and nothing is written. Sandbox, 2026-12-20: voiding a draft answers 400
// "Invoice not of valid status for modification", which classify answers as rejected.

import { createError, err, ok } from 'billfold/connector';
import type {
  CallContext,
  HandlerOf,
  JsonValue,
  ObjectHandler,
  Result,
} from 'billfold/connector';
import type { CurrencyCode, RemoteId } from 'billfold';
import {
  Bill,
  CreditNote,
  Invoice as UnifiedInvoice,
  VendorCredit,
} from 'billfold';
import { z } from 'zod';
import { classify } from './classify';
import { codeOf } from './item';
import type { Mapped } from './map/common';
import { documentBody } from './map/document-body';
import type { Body, DocumentFields } from './map/document-body';
import { Credit, Invoice, documentFrom, needsOptions } from './map/document';
import type { Kind, Source } from './map/document';
import { Pagination, recordOf } from './reads';
import { writeOf } from './request';
import { deletedOf } from './deleted';
import type { DeletedPath } from './deleted';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';
import { optionsFor } from './tracking-options';

const Invoices: z.ZodType<Sources<Source>> = z
  .object({ Invoices: z.array(Invoice), pagination: Pagination })
  .transform(({ Invoices: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

const Credits: z.ZodType<Sources<Source>> = z
  .object({ CreditNotes: z.array(Credit), pagination: Pagination })
  .transform(({ CreditNotes: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

/** One kind of document and the endpoint it is read from. */
interface DocumentKind<R> extends Kind<R> {
  /** The unified type, which names the operations. */
  readonly object: string;
  readonly path: DeletedPath;
  /** The element that holds the number of a document of this kind. */
  readonly numberName: string;
  readonly answer: z.ZodType<Sources<Source>>;
}

/** The documents of one answer, mapped. */
async function mappedFrom<R>(
  ctx: CallContext,
  kind: DocumentKind<R>,
  sources: readonly Source[],
): Promise<Result<readonly Mapped<R>[]>> {
  const options = await optionsFor(
    ctx,
    needsOptions(sources),
    `${kind.object}.tracking`,
  );
  return options.ok
    ? ok(sources.map(source => documentFrom(source, kind, options.value)))
    : options;
}

const QUERY = { unitdp: '4' };
const VOIDED: Body = { Status: 'VOIDED' };

/** What a document must have to be written: what a write needs of the record. */
interface Written {
  readonly status: string;
  readonly currency: CurrencyCode;
}

/** The code of each item the lines name, read once each. */
async function codesOf(
  ctx: CallContext,
  fields: DocumentFields,
): Promise<Result<ReadonlyMap<string, string>>> {
  const codes = new Map<string, string>();
  for (const [index, { itemId }] of (fields.lines ?? []).entries()) {
    if (itemId === undefined || codes.has(itemId)) {
      continue;
    }
    const code = await codeOf(ctx, itemId);
    if (!code.ok) {
      if (code.error.code !== 'not_found') {
        return code;
      }
      const path = `lines.${String(index)}.itemId`;
      const issues = [{ path, message: 'No item has this id.' }];
      return err(createError('rejected', { reason: 'other', issues }));
    }
    codes.set(itemId, code.value);
  }
  return ok(codes);
}

/** Sends one write of a document and maps the document it answers. */
async function sent<R>(
  ctx: CallContext,
  kind: DocumentKind<R>,
  write: { readonly id?: string; readonly body: Body },
): Promise<Result<R>> {
  const { id, body } = write;
  const request = writeOf(ctx, {
    method: id === undefined ? 'PUT' : 'POST',
    path: id === undefined ? kind.path : `${kind.path}/${id}`,
    operation: `${kind.object}.${id === undefined ? 'create' : 'update'}`,
    query: QUERY,
    body: { [kind.path]: [body] } satisfies JsonValue,
  });
  const found = await ctx.http.json(request, kind.answer, classify);
  if (!found.ok) {
    return found;
  }
  const records = await mappedFrom(ctx, kind, found.value.value.sources);
  return recordOf(records.ok ? ok({ records: records.value }) : records);
}

/** The body of a create or a change, with the codes of its items. */
async function bodyOf<R>(
  ctx: CallContext,
  kind: DocumentKind<R>,
  [fields, currency]: readonly [DocumentFields, CurrencyCode],
): Promise<Result<Body>> {
  const codes = await codesOf(ctx, fields);
  if (!codes.ok) {
    return codes;
  }
  const known = { numberName: kind.numberName, currency, codes: codes.value };
  return documentBody(fields, known);
}

type Writers<R> = Pick<
  ObjectHandler<
    R,
    DocumentFields & { readonly currency: CurrencyCode },
    DocumentFields
  >,
  'create' | 'update' | 'void' | 'delete'
>;

function writersOf<R extends Written>(
  kind: DocumentKind<R>,
  get: (ctx: CallContext, id: RemoteId) => Promise<Result<R>>,
): Writers<R> {
  /** Reads the document, then sends the body made from it. */
  const after = async (
    ctx: CallContext,
    id: RemoteId,
    make: (there: R) => Promise<Result<Body>>,
  ): Promise<Result<R>> => {
    const there = await get(ctx, id);
    if (!there.ok) {
      return there;
    }
    const body = await make(there.value);
    return body.ok ? await sent(ctx, kind, { id, body: body.value }) : body;
  };
  return {
    create: async (ctx, input) => {
      const body = await bodyOf(ctx, kind, [input, input.currency]);
      return body.ok
        ? await sent(ctx, kind, { body: { Type: kind.type, ...body.value } })
        : body;
    },
    update: async (ctx, id, changes) =>
      await after(
        ctx,
        id,
        async there =>
          await bodyOf(ctx, kind, [
            changes,
            changes.currency ?? there.currency,
          ]),
      ),
    void: async (ctx, id) =>
      await after(ctx, id, async () => await Promise.resolve(ok(VOIDED))),
    delete: async (ctx, id) => {
      const there = await get(ctx, id);
      if (!there.ok) {
        return there;
      }
      const body = { Status: 'DELETED' };
      // The answer is the deleted document, which reads as not found.
      const deleted = await sent(ctx, kind, { id, body });
      return deleted.ok || deleted.error.code === 'not_found'
        ? ok(undefined)
        : deleted;
    },
  };
}

const handlerOf = <R extends Written>(kind: DocumentKind<R>) => {
  const type = `Type=="${kind.type}"`;
  const readers = readersOf({
    object: kind.object,
    path: kind.path,
    query: QUERY,
    listQuery: { where: type },
    answer: kind.answer,
    mapAll: async (ctx, sources) => await mappedFrom(ctx, kind, sources),
  });
  return {
    ...readers,
    ...writersOf(kind, readers.get),
    listDeleted: deletedOf({
      object: kind.object,
      path: kind.path,
      kind: type,
    }),
  };
};

export const invoices: HandlerOf<'invoice'> = handlerOf({
  object: 'invoice',
  path: 'Invoices',
  numberName: 'InvoiceNumber',
  type: 'ACCREC',
  answer: Invoices,
  schema: UnifiedInvoice,
});

export const bills: HandlerOf<'bill'> = handlerOf({
  object: 'bill',
  path: 'Invoices',
  numberName: 'InvoiceNumber',
  type: 'ACCPAY',
  answer: Invoices,
  schema: Bill,
});

export const creditNotes: HandlerOf<'credit_note'> = handlerOf({
  object: 'credit_note',
  path: 'CreditNotes',
  numberName: 'CreditNoteNumber',
  type: 'ACCRECCREDIT',
  answer: Credits,
  schema: CreditNote,
});

export const vendorCredits: HandlerOf<'vendor_credit'> = handlerOf({
  object: 'vendor_credit',
  path: 'CreditNotes',
  numberName: 'CreditNoteNumber',
  type: 'ACCPAYCREDIT',
  answer: Credits,
  schema: VendorCredit,
});
