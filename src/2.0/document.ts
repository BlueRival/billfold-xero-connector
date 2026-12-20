// Reads invoices, bills, credit notes and vendor credits.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices (where, page, pageSize,
//   If-Modified-Since, unitdp)
// - https://developer.xero.com/documentation/api/accounting/creditnotes
// - https://developer.xero.com/documentation/api/accounting/trackingcategories (includeArchived)
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: unitdp on GET /Invoices,
//   /Invoices/{InvoiceID}, /CreditNotes and /CreditNotes/{CreditNoteID}
// Each kind is read from its endpoint filtered by its Type, with unit amounts to four decimal
// places. A list names a line's tracking option by its name and not its id, so when a line has no
// option id, one read of the tracking categories, archived ones included, turns the name into the
// id. Option names are unique within a category, ignoring case (a call against a demo company,
// 2026-12-20); a name that still matches two options is not guessed.

import { createError, err, ok } from 'billfold/connector';
import type {
  CallContext,
  HandlerOf,
  ObjectHandler,
  Result,
} from 'billfold/connector';
import {
  Bill,
  CreditNote,
  Invoice as UnifiedInvoice,
  VendorCredit,
} from 'billfold';
import type { ListQuery, RemoteId } from 'billfold';
import { z } from 'zod';
import { classify } from './classify';
import type { Mapped } from './map/common';
import { Credit, Invoice, documentFrom, needsOptions } from './map/document';
import type { Kind, OptionOf, Source } from './map/document';
import {
  Pagination,
  isXeroId,
  listRequest,
  pageFrom,
  pageOf,
  recordOf,
} from './reads';
import type { Endpoint } from './reads';
import { readOf } from './request';

/** The documents of one answer and how many pages there are. */
interface Sources {
  readonly sources: readonly Source[];
  readonly pageCount?: number | undefined;
}

const Invoices: z.ZodType<Sources> = z
  .object({ Invoices: z.array(Invoice), pagination: Pagination })
  .transform(({ Invoices: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

const Credits: z.ZodType<Sources> = z
  .object({ CreditNotes: z.array(Credit), pagination: Pagination })
  .transform(({ CreditNotes: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

/** One kind of document and the endpoint it is read from. */
interface DocumentKind<R> extends Kind<R> {
  /** The unified type, which names the operations. */
  readonly object: string;
  readonly path: string;
  readonly answer: z.ZodType<Sources>;
}

const keyOf = (categoryId: string, name: string): string =>
  `${categoryId}/${name.toLowerCase()}`;

const Options: z.ZodType<OptionOf> = z
  .object({
    TrackingCategories: z.array(
      z.object({
        TrackingCategoryID: z.string(),
        Options: z
          .array(z.object({ TrackingOptionID: z.string(), Name: z.string() }))
          .optional(),
      }),
    ),
  })
  .transform(({ TrackingCategories }): OptionOf => {
    const ids = new Map<string, string | undefined>();
    for (const category of TrackingCategories) {
      for (const option of category.Options ?? []) {
        const key = keyOf(category.TrackingCategoryID, option.Name);
        // A name that matches two options names neither.
        ids.set(key, ids.has(key) ? undefined : option.TrackingOptionID);
      }
    }
    return ({ TrackingCategoryID, Option }) =>
      Option === undefined
        ? undefined
        : ids.get(keyOf(TrackingCategoryID, Option));
  });

/** The ids of tracking options by name, read only when a document needs them. */
async function optionsFor(
  ctx: CallContext,
  sources: readonly Source[],
  operation: string,
): Promise<Result<OptionOf | undefined>> {
  if (!needsOptions(sources)) {
    return ok(undefined);
  }
  const request = readOf(ctx, {
    path: 'TrackingCategories',
    operation,
    query: { includeArchived: 'true' },
  });
  const found = await ctx.http.json(request, Options, classify);
  return found.ok ? ok(found.value.value) : found;
}

const UNITS = { unitdp: '4' } as const;

/** The documents of one answer, mapped. */
async function mappedFrom<R>(
  ctx: CallContext,
  kind: DocumentKind<R>,
  sources: readonly Source[],
): Promise<Result<readonly Mapped<R>[]>> {
  const options = await optionsFor(ctx, sources, `${kind.object}.tracking`);
  return options.ok
    ? ok(sources.map(source => documentFrom(source, kind, options.value)))
    : options;
}

/** What a list and a read of a document have in common. */
interface Read {
  readonly status: string;
  readonly updatedAt?: string;
}

function listOf<R extends Read>(
  kind: DocumentKind<R>,
): NonNullable<ObjectHandler<R, never, never>['list']> {
  const endpoint: Endpoint = {
    path: kind.path,
    operation: `${kind.object}.list`,
    paged: true,
    archived: false,
    changes: true,
    query: { where: `Type=="${kind.type}"`, ...UNITS },
  };
  return async (ctx: CallContext, query: ListQuery) => {
    const page = pageOf(query.cursor);
    if (!page.ok) {
      return page;
    }
    const request = listRequest(ctx, endpoint, query, page.value);
    const found = await ctx.http.json(request, kind.answer, classify);
    if (!found.ok) {
      return found;
    }
    const { sources, pageCount } = found.value.value;
    const records = await mappedFrom(ctx, kind, sources);
    return records.ok
      ? pageFrom({ records: records.value, pageCount }, page.value, query)
      : records;
  };
}

function getOf<R>(
  kind: DocumentKind<R>,
): NonNullable<ObjectHandler<R, never, never>['get']> {
  return async (ctx: CallContext, id: RemoteId) => {
    // Any other id cannot name a document, and a document of another kind is not found.
    if (!isXeroId(id)) {
      return err(createError('not_found'));
    }
    const request = readOf(ctx, {
      path: `${kind.path}/${id}`,
      operation: `${kind.object}.get`,
      query: UNITS,
    });
    const found = await ctx.http.json(request, kind.answer, classify);
    if (!found.ok) {
      return found;
    }
    const records = await mappedFrom(ctx, kind, found.value.value.sources);
    return recordOf(records.ok ? ok({ records: records.value }) : records);
  };
}

const handlerOf = <R extends Read>(
  kind: DocumentKind<R>,
): ObjectHandler<R, never, never> => ({
  list: listOf(kind),
  get: getOf(kind),
});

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
