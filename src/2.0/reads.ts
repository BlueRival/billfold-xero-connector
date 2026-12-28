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
} from '@billfold/server/connector';
import type {
  CallContext,
  HttpRequest,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import type { ListQuery, Page } from '@billfold/server';
import { z } from 'zod';
import { LEFT_OUT } from './map/common';
import type { Mapped } from './map/common';
import { readOf } from './request';

/** What a list needs of a record. */
interface Kept {
  readonly status: string;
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
export interface Endpoint {
  readonly path: string;
  readonly operation: string;
  /** Whether the endpoint takes page and pageSize. */
  readonly paged: boolean;
  /** Whether the endpoint takes includeArchived; without it, it answers archived records too. */
  readonly archived: boolean;
  /** Whether the endpoint takes If-Modified-Since. */
  readonly changes: boolean;
  /** What every request to the endpoint asks for, for example a filter. */
  readonly query?: Readonly<Record<string, string>>;
}

/** One endpoint that lists records, and how its answer maps to them. */
export interface Listing<R extends Kept> extends Endpoint {
  readonly schema: z.ZodType<Listed<R>>;
}

const Cursor = z.strictObject({ v: z.literal(1), page: z.int().min(1) });

// "The default page size is 100", which this keeps.
const PAGE_SIZE = 100;

/**
 * The pages of an endpoint that does not say how many there are, from the records on one of them:
 * after a full page there may be another, and after any other page there is none.
 */
export const untoldPages = (count: number): number =>
  count < PAGE_SIZE ? 0 : Number.POSITIVE_INFINITY;

function queryOf(
  listing: Endpoint,
  query: ListQuery,
  page: number,
): Readonly<Record<string, string>> {
  return {
    ...listing.query,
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

/** The records the caller asked for: archived ones only when asked for, changed since a time. */
function kept<R extends Kept>(
  records: readonly R[],
  { includeArchived, modifiedSince }: ListQuery,
): readonly R[] {
  const since = modifiedSince === undefined ? 0 : Date.parse(modifiedSince);
  return records.filter(
    ({ status, updatedAt }) =>
      (includeArchived === true || status !== 'archived') &&
      (updatedAt === undefined || Date.parse(updatedAt) >= since),
  );
}

/** The page a cursor names, the first without one. */
export function pageOf(cursor: string | undefined): Result<number> {
  if (cursor === undefined) {
    return ok(1);
  }
  const decoded = decodeCursor(cursor, Cursor);
  return decoded.ok ? ok(decoded.value.page) : decoded;
}

type List<R> = NonNullable<ObjectHandler<R, never, never>['list']>;

/** The request for one page of an endpoint. */
export function listRequest(
  ctx: CallContext,
  endpoint: Endpoint,
  [query, page]: readonly [ListQuery, number],
): HttpRequest {
  const since = endpoint.changes ? query.modifiedSince : undefined;
  return readOf(ctx, {
    path: endpoint.path,
    operation: endpoint.operation,
    query: queryOf(endpoint, query, page),
    ...(since === undefined ? {} : { since }),
  });
}

/** The records of one page the caller asked for, with a cursor to the next page if there is one. */
export function pageFrom<R extends Kept>(
  listed: Listed<R>,
  page: number,
  query: ListQuery,
): Result<Page<R>> {
  const items = mapped(listed.records);
  if (items === undefined) {
    return err(createError('response_invalid'));
  }
  return ok(nextOf({ items: kept(items, query) }, page, listed.pageCount));
}

/** The page with a cursor to the page after it, when there is one. */
export function nextOf<T>(
  result: Page<T>,
  page: number,
  pageCount: number | undefined,
): Page<T> {
  return page < (pageCount ?? 0)
    ? { ...result, nextCursor: encodeCursor({ v: 1, page: page + 1 }) }
    : result;
}

/** Lists the records of one endpoint, page by page where it pages. */
export function listOf<R extends Kept>(listing: Listing<R>): List<R> {
  return async (ctx: CallContext, query: ListQuery) => {
    const page = pageOf(query.cursor);
    if (!page.ok) {
      return page;
    }
    const request = listRequest(ctx, listing, [query, page.value]);
    const found = await ctx.http.json(request, listing.schema);
    return found.ok ? pageFrom(found.value.value, page.value, query) : found;
  };
}

// A list of several endpoints reads them one after the other. The cursor names the endpoint too.
const Place = z.strictObject({
  v: z.literal(1),
  endpoint: z.int().min(0),
  page: z.int().min(1),
});
type Place = z.infer<typeof Place>;

/** The page after this one: of the same endpoint, or the first of the next. */
const after = ({ v, endpoint, page }: Place, pageCount: number): Place =>
  page < pageCount
    ? { v, endpoint, page: page + 1 }
    : { v, endpoint: endpoint + 1, page: 1 };

const FIRST = encodeCursor({ v: 1, endpoint: 0, page: 1 });

/** Lists the records of several endpoints as one list. */
export function listEach<R extends Kept>(
  listings: readonly Listing<R>[],
): List<R> {
  return async (ctx: CallContext, query: ListQuery) => {
    const at = decodeCursor(query.cursor ?? FIRST, Place);
    if (!at.ok) {
      return at;
    }
    const { endpoint, page } = at.value;
    const listing = listings[endpoint];
    if (listing === undefined) {
      return err(createError('cursor_expired'));
    }
    const request = listRequest(ctx, listing, [query, page]);
    const found = await ctx.http.json(request, listing.schema);
    if (!found.ok) {
      return found;
    }
    const { records, pageCount } = found.value.value;
    const next = after(at.value, pageCount ?? 0);
    const read = pageFrom({ records }, page, query);
    return read.ok && next.endpoint < listings.length
      ? ok({ ...read.value, nextCursor: encodeCursor(next) })
      : read;
  };
}

/** The one record of an answer, refused when it holds none that is unified. */
export function recordOf<R>(found: Result<Listed<R>>): Result<R> {
  if (!found.ok) {
    return found;
  }
  const [record] = found.value.records;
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
  const found = await ctx.http.json(request, schema);
  return recordOf(found.ok ? ok(found.value.value) : found);
}

// Xero ids are UUIDs (the Accounts, Contacts, Items and TrackingCategories pages).
const XERO_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a text can be a Xero id. */
export const isXeroId = (id: string): boolean => XERO_ID.test(id);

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
  return isXeroId(id)
    ? await readOne(ctx, `${collection}/${id}`, options)
    : err(createError('not_found'));
}
