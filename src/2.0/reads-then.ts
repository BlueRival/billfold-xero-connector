// Lists and reads records whose mapping needs other reads first, such as the names of tracking
// options or the currency of the organisation. Paging is that of reads.ts.

import { createError, err, ok } from 'billfold/connector';
import type { CallContext, ObjectHandler, Result } from 'billfold/connector';
import type { ListQuery, RemoteId } from 'billfold';
import { z } from 'zod';
import { classify } from './classify';
import type { Mapped } from './map/common';
import { isXeroId, listRequest, pageFrom, pageOf, recordOf } from './reads';
import { readOf } from './request';

/** The records of one answer as Xero gives them, and how many pages there are. */
export interface Sources<S> {
  readonly sources: readonly S[];
  readonly pageCount?: number | undefined;
}

/** What a list and a read of a record have in common. */
interface Read {
  readonly status: string;
  readonly updatedAt?: string;
}

/** One kind of record, the endpoint it is read from, and how its answer is mapped. */
export interface Reader<S, R> {
  /** The unified type, which names the operations. */
  readonly object: string;
  readonly path: string;
  /** Sent with every list and read, besides paging. */
  readonly query: Readonly<Record<string, string>>;
  /** Sent with a list only, for example a where clause. */
  readonly listQuery: Readonly<Record<string, string>>;
  readonly answer: z.ZodType<Sources<S>>;
  /** Maps the records of one answer, after the reads that mapping needs. */
  readonly mapAll: (
    ctx: CallContext,
    sources: readonly S[],
  ) => Promise<Result<readonly Mapped<R>[]>>;
}

function listOf<S, R extends Read>(
  reader: Reader<S, R>,
): NonNullable<ObjectHandler<R, never, never>['list']> {
  const endpoint = {
    path: reader.path,
    operation: `${reader.object}.list`,
    paged: true,
    archived: false,
    changes: true,
    query: { ...reader.listQuery, ...reader.query },
  };
  return async (ctx: CallContext, query: ListQuery) => {
    const page = pageOf(query.cursor);
    if (!page.ok) {
      return page;
    }
    const request = listRequest(ctx, endpoint, query, page.value);
    const found = await ctx.http.json(request, reader.answer, classify);
    if (!found.ok) {
      return found;
    }
    const { sources, pageCount } = found.value.value;
    const records = await reader.mapAll(ctx, sources);
    return records.ok
      ? pageFrom({ records: records.value, pageCount }, page.value, query)
      : records;
  };
}

function getOf<S, R>(
  reader: Reader<S, R>,
): NonNullable<ObjectHandler<R, never, never>['get']> {
  return async (ctx: CallContext, id: RemoteId) => {
    // Any other id cannot name a record, and a record of another kind is not found.
    if (!isXeroId(id)) {
      return err(createError('not_found'));
    }
    const request = readOf(ctx, {
      path: `${reader.path}/${id}`,
      operation: `${reader.object}.get`,
      query: reader.query,
    });
    const found = await ctx.http.json(request, reader.answer, classify);
    if (!found.ok) {
      return found;
    }
    const records = await reader.mapAll(ctx, found.value.value.sources);
    return recordOf(records.ok ? ok({ records: records.value }) : records);
  };
}

/** The list and the read of one kind of record. */
export const readersOf = <S, R extends Read>(
  reader: Reader<S, R>,
): Required<Pick<ObjectHandler<R, never, never>, 'list' | 'get'>> => ({
  list: listOf(reader),
  get: getOf(reader),
});
