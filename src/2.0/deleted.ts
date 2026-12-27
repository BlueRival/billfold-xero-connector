// Lists deleted records. Xero keeps a deleted record and gives it the status DELETED; it offers no
// feed of deletes and no hard delete of these records.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices and .../creditnotes (Status
//   DELETED, the where filter, If-Modified-Since)
// - https://developer.xero.com/documentation/api/accounting/manualjournals ("DELETED: A Deleted
//   Draft ManualJournal" on the types page)
// Demo company calls on 2026-12-20, after a draft invoice, a draft vendor credit and a draft manual
// journal were deleted: a where filter on Type and Status with If-Modified-Since answers just the
// deleted record, and its UpdatedDateUTC is the time of the delete.

import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { DeletedRecord } from '@billfold/server';
import type { Page } from '@billfold/server';
import { z } from 'zod';
import { instantFrom } from './dates';
import type { Sources } from './reads-then';
import { Pagination, listRequest, nextOf, pageOf } from './reads';
import type { Endpoint } from './reads';

type ListDeleted = NonNullable<
  ObjectHandler<never, never, never>['listDeleted']
>;

/** One deleted record as Xero gives it. */
interface Gone {
  readonly id: string;
  readonly at: string;
}

const Time = z.string();

const INVOICES: z.ZodType<Sources<Gone>> = z
  .object({
    Invoices: z.array(
      z.object({ InvoiceID: z.string(), UpdatedDateUTC: Time }),
    ),
    pagination: Pagination,
  })
  .transform(({ Invoices: records, pagination }) => ({
    sources: records.map(({ InvoiceID, UpdatedDateUTC }) => ({
      id: InvoiceID,
      at: UpdatedDateUTC,
    })),
    pageCount: pagination?.pageCount,
  }));

const CREDIT_NOTES: z.ZodType<Sources<Gone>> = z
  .object({
    CreditNotes: z.array(
      z.object({ CreditNoteID: z.string(), UpdatedDateUTC: Time }),
    ),
    pagination: Pagination,
  })
  .transform(({ CreditNotes: records, pagination }) => ({
    sources: records.map(({ CreditNoteID, UpdatedDateUTC }) => ({
      id: CreditNoteID,
      at: UpdatedDateUTC,
    })),
    pageCount: pagination?.pageCount,
  }));

const MANUAL_JOURNALS: z.ZodType<Sources<Gone>> = z
  .object({
    ManualJournals: z.array(
      z.object({ ManualJournalID: z.string(), UpdatedDateUTC: Time }),
    ),
    pagination: Pagination,
  })
  .transform(({ ManualJournals: records, pagination }) => ({
    sources: records.map(({ ManualJournalID, UpdatedDateUTC }) => ({
      id: ManualJournalID,
      at: UpdatedDateUTC,
    })),
    pageCount: pagination?.pageCount,
  }));

const ANSWERS = {
  Invoices: INVOICES,
  CreditNotes: CREDIT_NOTES,
  ManualJournals: MANUAL_JOURNALS,
} as const;

const DELETED = 'Status=="DELETED"';

/** The deleted records, or nothing when one of them cannot be read. */
function deletedFrom(
  sources: readonly Gone[],
): readonly DeletedRecord[] | undefined {
  const records = z
    .array(DeletedRecord)
    .safeParse(
      sources.map(({ id, at }) => ({ id, deletedAt: instantFrom(at) })),
    );
  return records.data;
}

/** An endpoint whose deleted records can be listed. */
export type DeletedPath = keyof typeof ANSWERS;

/** What lists the deleted records of one kind. */
export interface Deleted {
  /** The unified type, which names the operation. */
  readonly object: string;
  readonly path: DeletedPath;
  /** A where clause that picks the kind, when the endpoint holds others too. */
  readonly kind?: string;
}

const endpointOf = ({ object, path, kind }: Deleted): Endpoint => ({
  path,
  operation: `${object}.list_deleted`,
  paged: true,
  archived: false,
  changes: true,
  query: { where: kind === undefined ? DELETED : `${kind} AND ${DELETED}` },
});

/** Lists the records of one kind deleted since a time, page by page. */
export function deletedOf(deleted: Deleted): ListDeleted {
  const endpoint = endpointOf(deleted);
  return async (
    ctx: CallContext,
    { since, cursor },
  ): Promise<Result<Page<DeletedRecord>>> => {
    const page = pageOf(cursor);
    if (!page.ok) {
      return page;
    }
    const query = { modifiedSince: since };
    const request = listRequest(ctx, endpoint, [query, page.value]);
    const found = await ctx.http.json(request, ANSWERS[deleted.path]);
    if (!found.ok) {
      return found;
    }
    const { sources, pageCount } = found.value.value;
    const items = deletedFrom(sources);
    return items === undefined
      ? err(createError('response_invalid'))
      : ok(nextOf({ items }, page.value, pageCount));
  };
}
