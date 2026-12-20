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

import { ok } from 'billfold/connector';
import type { CallContext, HandlerOf, Result } from 'billfold/connector';
import {
  Bill,
  CreditNote,
  Invoice as UnifiedInvoice,
  VendorCredit,
} from 'billfold';
import { z } from 'zod';
import type { Mapped } from './map/common';
import { Credit, Invoice, documentFrom, needsOptions } from './map/document';
import type { Kind, Source } from './map/document';
import { Pagination } from './reads';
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

const handlerOf = <R extends { readonly status: string }>(
  kind: DocumentKind<R>,
) => {
  const type = `Type=="${kind.type}"`;
  return {
    ...readersOf({
      object: kind.object,
      path: kind.path,
      query: { unitdp: '4' },
      listQuery: { where: type },
      answer: kind.answer,
      mapAll: async (ctx, sources) => await mappedFrom(ctx, kind, sources),
    }),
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
  type: 'ACCREC',
  answer: Invoices,
  schema: UnifiedInvoice,
});

export const bills: HandlerOf<'bill'> = handlerOf({
  object: 'bill',
  path: 'Invoices',
  type: 'ACCPAY',
  answer: Invoices,
  schema: Bill,
});

export const creditNotes: HandlerOf<'credit_note'> = handlerOf({
  object: 'credit_note',
  path: 'CreditNotes',
  type: 'ACCRECCREDIT',
  answer: Credits,
  schema: CreditNote,
});

export const vendorCredits: HandlerOf<'vendor_credit'> = handlerOf({
  object: 'vendor_credit',
  path: 'CreditNotes',
  type: 'ACCPAYCREDIT',
  answer: Credits,
  schema: VendorCredit,
});
