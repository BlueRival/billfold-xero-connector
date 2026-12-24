import { Instant } from '@billfold/server';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  bills,
  creditNotes,
  invoices,
  vendorCredits,
} from '../../../../connectors/xero/src/2.0/document';
import { journalEntries } from '../../../../connectors/xero/src/2.0/journal';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the answers of a demo company on 2026-12-20, after a draft invoice, a draft vendor
// credit and a draft manual journal were deleted, with invented values.
const ID = 'b1000000-0000-4000-8000-000000000001';
const DELETED_AT = '/Date(1767225600500+0000)/';
const SINCE = Instant.parse('2026-01-01T00:00:00.750Z');

type Handler = typeof invoices;

const listDeleted = async (
  handler: Handler | typeof journalEntries,
  replies: readonly HttpResponse[],
  cursor?: string,
) => {
  const { http, sent } = mockHttp(replies);
  if (handler.listDeleted === undefined) {
    throw new Error('The handler lists no deleted records.');
  }
  const found = await handler.listDeleted(callContext(http), {
    since: SINCE,
    ...(cursor === undefined ? {} : { cursor }),
  });
  return { found, sent };
};

const invoicePage = (
  records: readonly { readonly InvoiceID: string }[],
  pageCount = 1,
) => ({
  Invoices: records.map(record => ({
    Status: 'DELETED',
    Type: 'ACCREC',
    UpdatedDateUTC: DELETED_AT,
    ...record,
  })),
  pagination: { page: 1, pageSize: 100, pageCount },
});

const codeOf = (found: {
  readonly ok: boolean;
  readonly error?: { readonly code: string };
}) => (found.ok ? 'ok' : found.error?.code);

describe('the deleted records of a Xero organisation', () => {
  it('lists deleted invoices changed since a time', async () => {
    const { found, sent } = await listDeleted(invoices, [
      reply(invoicePage([{ InvoiceID: ID }])),
    ]);
    expect(found).toEqual({
      ok: true,
      value: { items: [{ id: ID, deletedAt: '2026-01-01T00:00:00.500Z' }] },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://api.xero.com/api.xro/2.0/Invoices',
      operation: 'invoice.list_deleted',
      query: {
        where: 'Type=="ACCREC" AND Status=="DELETED"',
        page: '1',
        pageSize: '100',
      },
    });
    expect(sent[0]?.headers?.['if-modified-since']).toBe('2026-01-01T00:00:00');
  });

  it('asks for the deleted records of each kind of document', async () => {
    const asked = [];
    for (const handler of [bills, creditNotes, vendorCredits]) {
      const { sent } = await listDeleted(handler, [
        reply({ Invoices: [], CreditNotes: [] }),
      ]);
      asked.push([sent[0]?.url.split('/').pop(), sent[0]?.query?.['where']]);
    }
    expect(asked).toEqual([
      ['Invoices', 'Type=="ACCPAY" AND Status=="DELETED"'],
      ['CreditNotes', 'Type=="ACCRECCREDIT" AND Status=="DELETED"'],
      ['CreditNotes', 'Type=="ACCPAYCREDIT" AND Status=="DELETED"'],
    ]);
  });

  it('lists deleted credits by their credit note id', async () => {
    const { found } = await listDeleted(vendorCredits, [
      reply({
        CreditNotes: [
          { CreditNoteID: ID, Status: 'DELETED', UpdatedDateUTC: DELETED_AT },
        ],
      }),
    ]);
    expect(found.ok ? found.value.items.map(({ id }) => id) : []).toEqual([ID]);
  });

  it('lists deleted draft journals', async () => {
    const { found, sent } = await listDeleted(journalEntries, [
      reply({
        ManualJournals: [
          {
            ManualJournalID: ID,
            Status: 'DELETED',
            UpdatedDateUTC: DELETED_AT,
          },
        ],
      }),
    ]);
    expect(found.ok ? found.value.items : []).toEqual([
      { id: ID, deletedAt: '2026-01-01T00:00:00.500Z' },
    ]);
    expect(sent[0]).toMatchObject({
      url: 'https://api.xero.com/api.xro/2.0/ManualJournals',
      operation: 'journal_entry.list_deleted',
      query: { where: 'Status=="DELETED"', page: '1', pageSize: '100' },
    });
  });

  it('gives a cursor to the next page and reads the page it names', async () => {
    const first = await listDeleted(invoices, [
      reply(invoicePage([{ InvoiceID: ID }], 2)),
    ]);
    const cursor = first.found.ok ? first.found.value.nextCursor : undefined;
    const second = await listDeleted(
      invoices,
      [reply(invoicePage([], 2))],
      cursor,
    );
    expect(second.sent[0]?.query?.['page']).toBe('2');
    expect(second.found.ok ? second.found.value : undefined).toEqual({
      items: [],
    });
  });

  it('refuses a cursor it did not give', async () => {
    const { found, sent } = await listDeleted(invoices, [], 'not-a-cursor');
    expect(codeOf(found)).toBe('cursor_expired');
    expect(sent).toHaveLength(0);
  });

  it('refuses an answer whose time or id it cannot read', async () => {
    const time = await listDeleted(invoices, [
      reply({
        Invoices: [
          { InvoiceID: ID, Status: 'DELETED', UpdatedDateUTC: 'yesterday' },
        ],
      }),
    ]);
    const id = await listDeleted(invoices, [
      reply(invoicePage([{ InvoiceID: '' }])),
    ]);
    expect([codeOf(time.found), codeOf(id.found)]).toEqual([
      'response_invalid',
      'response_invalid',
    ]);
  });

  it('passes on a refused read', async () => {
    const { found } = await listDeleted(invoices, [
      reply({ Title: 'Forbidden' }, 403),
    ]);
    expect(codeOf(found)).toBe('permission_denied');
  });
});
