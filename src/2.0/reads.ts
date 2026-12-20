// Lists records, a page at a time where the endpoint pages, and reads one record by its path.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/requests-and-responses (paging: "page"
//   and "pageSize", and the "pagination" element with "pageCount")
// - https://developer.xero.com/documentation/api/accounting/contacts (page, pageSize, includeArchived)
// Accounts, Items, TaxRates and TrackingCategories are not paged: one call answers every record.
// A read of one record by its path answers a list that holds that record.

import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from 'billfold/connector';
import type { CallContext, ObjectHandler, Result } from 'billfold/connector';
import type { ListQuery, Page, RecordStatus } from 'billfold';
import { z } from 'zod';
import { classify } from './classify';
import { LEFT_OUT } from './map/common';
import type { Mapped } from './map/common';
import { readOf } from './request';

/** What a list needs of a record. */
interface Kept {
  readonly status: RecordStatus;
  readonly updatedAt?: string;
}

/** The records of one answer and, for a paged endpoint, how many pages there are. */
export interface Listed<R> {
  readonly records: readonly Mapped<R>[];
  readonly pageCount?: number | undefined;
}

/** The pagination element of a paged answer. */
export const Pagination = z.object({ pageCount: z.int().min(0) }).optional();

/** One endpoint that lists records. */
export interface Listing<R extends Kept> {
  readonly path: string;
  readonly operation: string;
  readonly schema: z.ZodType<Listed<R>>;
  /** Whether the endpoint takes page and pageSize. */
  readonly paged: boolean;
  /** Whether the endpoint takes includeArchived; without it, it answers archived records too. */
  readonly archived: boolean;
  /** Whether the endpoint takes If-Modified-Since. */
  readonly changes: boolean;
}

const Cursor = z.strictObject({ v: z.literal(1), page: z.int().min(1) });

// "The default page size is 100", which this keeps.
const PAGE_SIZE = 100;

function queryOf<R extends Kept>(
  listing: Listing<R>,
  query: ListQuery,
  page: number,
): Readonly<Record<string, string>> {
  return {
    ...(listing.paged
      ? {
          page: String(page),
          pageSize: String(query.pageSize ?? PAGE_SIZE),
        }
      : {}),
    ...(listing.archived && query.includeArchived === true
      ? { includeArchived: 'true' }
      : {}),
  };
}

/** The records less those left out, or nothing when one of them could not be mapped. */
export function mapped<R>(
  records: readonly Mapped<R>[],
): readonly R[] | undefined {
  if (records.includes(undefined)) {
    return undefined;
  }
  return records.flatMap(record =>
    record === LEFT_OUT || record === undefined ? [] : [record],
  );
}

/** The records the caller asked for: active ones unless archived are asked for, changed since a time. */
function kept<R extends Kept>(
  records: readonly R[],
  { includeArchived, modifiedSince }: ListQuery,
): readonly R[] {
  const since = modifiedSince === undefined ? 0 : Date.parse(modifiedSince);
  return records.filter(
    ({ status, updatedAt }) =>
      (includeArchived === true || status === 'active') &&
      (updatedAt === undefined || Date.parse(updatedAt) >= since),
  );
}

function pageOf(cursor: string | undefined): Result<number> {
  if (cursor === undefined) {
    return ok(1);
  }
  const decoded = decodeCursor(cursor, Cursor);
  return decoded.ok ? ok(decoded.value.page) : decoded;
}

type List<R> = NonNullable<ObjectHandler<R, never, never>['list']>;

/** Lists the records of one endpoint, page by page where it pages. */
export function listOf<R extends Kept>(listing: Listing<R>): List<R> {
  return async (ctx: CallContext, query: ListQuery) => {
    const page = pageOf(query.cursor);
    if (!page.ok) {
      return page;
    }
    const since = listing.changes ? query.modifiedSince : undefined;
    const request = readOf(ctx, {
      path: listing.path,
      operation: listing.operation,
      query: queryOf(listing, query, page.value),
      ...(since === undefined ? {} : { since }),
    });
    const found = await ctx.http.json(request, listing.schema, classify);
    const items = found.ok ? mapped(found.value.value.records) : undefined;
    if (!found.ok || items === undefined) {
      return found.ok ? err(createError('response_invalid')) : found;
    }
    const more = page.value < (found.value.value.pageCount ?? 0);
    const result: Page<R> = { items: kept(items, query) };
    return ok(
      more
        ? {
            ...result,
            nextCursor: encodeCursor({ v: 1, page: page.value + 1 }),
          }
        : result,
    );
  };
}

/** The one record of an answer, refused when it holds none that is unified. */
export function recordOf<R>(
  found: Result<{ readonly value: Listed<R> }>,
): Result<R> {
  if (!found.ok) {
    return found;
  }
  const [record] = found.value.value.records;
  if (record === LEFT_OUT) {
    return err(createError('not_found'));
  }
  return record === undefined
    ? err(createError('response_invalid'))
    : ok(record);
}

/** Reads one record by its path, for example `Accounts/{id}`. */
export async function readOne<R>(
  ctx: CallContext,
  path: string,
  {
    operation,
    schema,
  }: { readonly operation: string; readonly schema: z.ZodType<Listed<R>> },
): Promise<Result<R>> {
  const request = readOf(ctx, { path, operation });
  return recordOf(await ctx.http.json(request, schema, classify));
}

// Xero ids are UUIDs (the Accounts, Contacts, Items and TrackingCategories pages).
const XERO_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads one record by its Xero id, for example `Contacts` and an id. Any other id names no record:
 * Xero would read `Contacts/{ContactNumber}` and `Items/{Code}` too, which are not ids.
 */
export async function readById<R>(
  ctx: CallContext,
  [collection, id]: readonly [string, string],
  options: {
    readonly operation: string;
    readonly schema: z.ZodType<Listed<R>>;
  },
): Promise<Result<R>> {
  return XERO_ID.test(id)
    ? await readOne(ctx, `${collection}/${id}`, options)
    : err(createError('not_found'));
}
