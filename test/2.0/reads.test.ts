import { ListQuery, RemoteId } from '@billfold/server';
import { encodeCursor } from '@billfold/server/connector';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LEFT_OUT } from '../../../../connectors/xero/src/2.0/map/common';
import {
  Pagination,
  listOf,
  readById,
} from '../../../../connectors/xero/src/2.0/reads';
import type { Listing } from '../../../../connectors/xero/src/2.0/reads';
import { callContext, mockHttp, reply } from '../mock';

interface Row {
  readonly id: string;
  readonly status: string;
  readonly updatedAt?: string;
}

// A row named "gone" has no unified equivalent; a row named "broken" cannot be mapped.
const Rows = z
  .object({
    Rows: z.array(
      z.object({
        id: z.string(),
        status: z.enum(['active', 'archived', 'open']),
        updatedAt: z.string().optional(),
      }),
    ),
    pagination: Pagination,
  })
  .transform(({ Rows: rows, pagination }) => ({
    records: rows.map(row => {
      if (row.id === 'gone') {
        return LEFT_OUT;
      }
      if (row.id === 'broken') {
        return undefined;
      }
      const { updatedAt, ...rest } = row;
      return updatedAt === undefined ? rest : { ...rest, updatedAt };
    }),
    pageCount: pagination?.pageCount,
  }));

const LISTING: Listing<Row> = {
  path: 'Rows',
  operation: 'row.list',
  schema: Rows,
  paged: true,
  archived: true,
  changes: true,
};

const BASE = 'https://api.xero.com/api.xro/2.0/Rows';
const ACTIVE = {
  id: 'a',
  status: 'active',
  updatedAt: '2026-01-02T00:00:00.000Z',
} as const;
const ARCHIVED = { id: 'b', status: 'archived' } as const;

const list = async (
  body: JsonValue,
  query: ListQuery = {},
  listing: Listing<Row> = LISTING,
  status = 200,
) => {
  const { http, sent } = mockHttp([reply(body, status)]);
  const found = await listOf(listing)(callContext(http), query);
  return { found, sent };
};

describe('a list of Xero records', () => {
  it('asks for the first page at the default size and gives a cursor to the next', async () => {
    const { found, sent } = await list({
      Rows: [ACTIVE],
      pagination: { pageCount: 2 },
    });
    expect(sent[0]?.query).toEqual({ page: '1', pageSize: '100' });
    expect(found).toEqual({
      ok: true,
      value: { items: [ACTIVE], nextCursor: encodeCursor({ v: 1, page: 2 }) },
    });
  });

  it('reads the page a cursor names at the size asked for and stops at the last page', async () => {
    const { found, sent } = await list(
      { Rows: [ACTIVE], pagination: { pageCount: 2 } },
      { cursor: encodeCursor({ v: 1, page: 2 }), pageSize: 5 },
    );
    expect(sent[0]?.query).toEqual({ page: '2', pageSize: '5' });
    expect(found).toEqual({ ok: true, value: { items: [ACTIVE] } });
  });

  it('refuses a cursor it did not make, without a request', async () => {
    const { found, sent } = await list(
      { Rows: [] },
      { cursor: 'not-a-cursor' },
    );
    expect(sent).toEqual([]);
    expect(found.ok ? undefined : found.error.code).toBe('cursor_expired');
  });

  it('keeps archived records only when they are asked for, and asks Xero for them', async () => {
    const without = await list({ Rows: [ACTIVE, ARCHIVED] });
    expect(without.found.ok && without.found.value.items).toEqual([ACTIVE]);
    const asked = await list(
      { Rows: [ACTIVE, ARCHIVED] },
      { includeArchived: true },
    );
    expect(asked.sent[0]?.query).toEqual({
      page: '1',
      pageSize: '100',
      includeArchived: 'true',
    });
    expect(asked.found.ok && asked.found.value.items).toEqual([
      ACTIVE,
      ARCHIVED,
    ]);
  });

  it('never asks for archived records from an endpoint that answers them anyway', async () => {
    const { found, sent } = await list(
      { Rows: [ACTIVE, ARCHIVED] },
      { includeArchived: true },
      { ...LISTING, paged: false, archived: false },
    );
    expect(sent[0]?.query).toEqual({});
    expect(found.ok && found.value.items).toEqual([ACTIVE, ARCHIVED]);
  });

  it('asks for changes from the second of modifiedSince and drops older records', async () => {
    const older = {
      id: 'c',
      status: 'active',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const { found, sent } = await list(
      { Rows: [ACTIVE, older, ARCHIVED] },
      ListQuery.parse({
        modifiedSince: '2026-01-01T12:30:45.678Z',
        includeArchived: true,
      }),
    );
    expect(sent[0]?.headers?.['if-modified-since']).toBe('2026-01-01T12:30:45');
    // A record with no time of change is kept: Xero already chose it.
    expect(found.ok && found.value.items).toEqual([ACTIVE, ARCHIVED]);
  });

  it('keeps records whose status is not archived, and sends the fixed query of the endpoint', async () => {
    const open = { id: 'd', status: 'open' } as const;
    const { found, sent } = await list(
      { Rows: [open, ARCHIVED] },
      {},
      { ...LISTING, query: { where: 'Type=="ROW"' } },
    );
    expect(sent[0]?.query).toEqual({
      page: '1',
      pageSize: '100',
      where: 'Type=="ROW"',
    });
    expect(found.ok && found.value.items).toEqual([open]);
  });

  it('sends no If-Modified-Since to an endpoint that does not take it', async () => {
    const { sent } = await list(
      { Rows: [] },
      ListQuery.parse({ modifiedSince: '2026-01-01T00:00:00.000Z' }),
      { ...LISTING, changes: false },
    );
    expect(sent[0]?.headers).not.toHaveProperty('if-modified-since');
  });

  it('leaves out records with no unified equivalent', async () => {
    const { found } = await list({
      Rows: [ACTIVE, { id: 'gone', status: 'active' }],
    });
    expect(found.ok && found.value.items).toEqual([ACTIVE]);
  });

  it('refuses an answer with a record it cannot map', async () => {
    const { found } = await list({
      Rows: [ACTIVE, { id: 'broken', status: 'active' }],
    });
    expect(found.ok ? undefined : found.error.code).toBe('response_invalid');
  });

  it('passes on a refusal from Xero', async () => {
    const { found } = await list({}, {}, LISTING, 401);
    expect(found.ok).toBe(false);
  });
});

describe('a read of one Xero record by its id', () => {
  const ID = '6d1f2e3a-4b5c-4d6e-8f70-8192a3b4c5d6';
  const read = async (body: JsonValue, id = ID, status = 200) => {
    const { http, sent } = mockHttp([reply(body, status)]);
    const found = await readById(
      callContext(http),
      ['Rows', RemoteId.parse(id)],
      {
        operation: 'row.get',
        schema: Rows,
      },
    );
    return { found, sent };
  };

  it('reads the record at its path', async () => {
    const { found, sent } = await read({ Rows: [ACTIVE] });
    expect(sent[0]?.url).toBe(`${BASE}/${ID}`);
    expect(sent[0]?.operation).toBe('row.get');
    expect(found).toEqual({ ok: true, value: ACTIVE });
  });

  it('finds nothing for an id that is not a Xero id, without a request', async () => {
    const { found, sent } = await read({ Rows: [ACTIVE] }, 'BREAD-1');
    expect(sent).toEqual([]);
    expect(found.ok ? undefined : found.error.code).toBe('not_found');
  });

  it('finds nothing when the record has no unified equivalent', async () => {
    const { found } = await read({ Rows: [{ id: 'gone', status: 'active' }] });
    expect(found.ok ? undefined : found.error.code).toBe('not_found');
  });

  it('refuses an answer that holds no record it can map', async () => {
    const empty = await read({ Rows: [] });
    expect(empty.found.ok ? undefined : empty.found.error.code).toBe(
      'response_invalid',
    );
    const failed = await read({}, ID, 404);
    expect(failed.found.ok).toBe(false);
  });
});
