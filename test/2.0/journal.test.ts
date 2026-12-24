import { RemoteId } from '@billfold/server';
import type { ListQuery } from '@billfold/server';
import type { HttpResponse, JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { journalEntries } from '../../../../connectors/xero/src/2.0/journal';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the ManualJournals, Organisation and TrackingCategories answers of a demo company
// call, 2026-12-20, with invented values.
const ID = '91000000-0000-4000-8000-000000000001';
const CASH = 'a1000000-0000-4000-8000-000000000001';
const SALES = 'a1000000-0000-4000-8000-000000000002';
const CATEGORY = 'e1000000-0000-4000-8000-000000000001';
const OPTION = 'e2000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const line = (amount: number, fields: Fields = {}) => ({
  Description: 'Opening balance',
  TaxType: 'NONE',
  TaxAmount: 0,
  LineAmount: amount,
  AccountCode: '090',
  Tracking: [],
  AccountID: CASH,
  IsBlank: false,
  ...fields,
});

const journal = (fields: Fields = {}) => ({
  Date: MIDNIGHT,
  Status: 'POSTED',
  LineAmountTypes: 'NoTax',
  UpdatedDateUTC: MIDNIGHT,
  ManualJournalID: ID,
  Narration: 'Opening balances',
  JournalLines: [
    line(12.5),
    line(-12.5, { AccountID: SALES, Description: null }),
  ],
  ShowOnCashBasisReports: true,
  HasAttachments: false,
  ...fields,
});

const page = (records: readonly JsonValue[], pageCount = 1) => ({
  ManualJournals: [...records],
  pagination: { page: 1, pageSize: 100, pageCount },
});

const ORGANISATION = { Organisations: [{ Name: 'Demo', BaseCurrency: 'USD' }] };

const CATEGORIES = {
  TrackingCategories: [
    {
      TrackingCategoryID: CATEGORY,
      Options: [{ TrackingOptionID: OPTION, Name: 'North' }],
    },
  ],
};

const listJournals = async (
  replies: readonly HttpResponse[],
  query: ListQuery = {},
) => {
  const { http, sent } = mockHttp(replies);
  if (journalEntries.list === undefined) {
    throw new Error('The adapter has no list of journal entries.');
  }
  const found = await journalEntries.list(callContext(http), query);
  return { found, sent, items: found.ok ? found.value.items : [] };
};

const getJournal = async (id: string, replies: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(replies);
  if (journalEntries.get === undefined) {
    throw new Error('The adapter has no read of a journal entry.');
  }
  return {
    found: await journalEntries.get(callContext(http), RemoteId.parse(id)),
    sent,
  };
};

const codeOf = (found: {
  readonly ok: boolean;
  readonly error?: { readonly code: string };
}) => (found.ok ? 'ok' : found.error?.code);

describe('the manual journals of a Xero organisation', () => {
  it('lists journals in the base currency and maps every field', async () => {
    const { items, sent } = await listJournals([
      reply(page([journal()])),
      reply(ORGANISATION),
    ]);
    expect(sent.map(({ url }) => url)).toEqual([
      'https://api.xero.com/api.xro/2.0/ManualJournals',
      'https://api.xero.com/api.xro/2.0/Organisation',
    ]);
    expect(sent[0]?.query).toEqual({ page: '1', pageSize: '100' });
    expect(items).toEqual([
      {
        id: ID,
        updatedAt: '2026-01-01T00:00:00.000Z',
        date: '2026-01-01',
        currency: 'USD',
        memo: 'Opening balances',
        status: 'posted',
        lines: [
          {
            accountId: CASH,
            side: 'debit',
            amount: 1250,
            description: 'Opening balance',
            taxRateId: 'NONE',
            tracking: [],
          },
          {
            accountId: SALES,
            side: 'credit',
            amount: 1250,
            taxRateId: 'NONE',
            tracking: [],
          },
        ],
      },
    ]);
  });

  it('maps drafts and voided journals and leaves deleted drafts out', async () => {
    const { items } = await listJournals([
      reply(
        page([
          journal({ Status: 'DRAFT' }),
          journal({ Status: 'DELETED' }),
          journal({ Status: 'VOIDED' }),
        ]),
      ),
      reply(ORGANISATION),
    ]);
    expect(items.map(({ status }) => status)).toEqual(['draft', 'void']);
  });

  it('turns a tracking option named by its name into its id', async () => {
    const tracked = line(12.5, {
      Tracking: [
        { TrackingCategoryID: CATEGORY, Name: 'Region', Option: 'north' },
      ],
    });
    const { items, sent } = await listJournals([
      reply(page([journal({ JournalLines: [tracked, line(-12.5)] })])),
      reply(ORGANISATION),
      reply(CATEGORIES),
    ]);
    expect(sent[2]?.query).toEqual({ includeArchived: 'true' });
    expect(items[0]?.lines[0]?.tracking).toEqual([
      { categoryId: CATEGORY, optionId: OPTION },
    ]);
  });

  // Sandbox, 2026-12-23: the same entry made with each line amount type. TaxAmount has the sign of
  // its line.
  it.each([
    ['Exclusive', 100, 'debit'],
    ['Inclusive', 120, 'debit'],
    ['Exclusive', -100, 'credit'],
    ['Inclusive', -120, 'credit'],
  ])(
    'reads the tax of a line next to its amount without tax: %s %s',
    async (LineAmountTypes, amount, side) => {
      const taxed = { TaxType: 'INPUT2', TaxAmount: 20 * Math.sign(amount) };
      const JournalLines = [
        line(amount, taxed),
        line(-120 * Math.sign(amount)),
      ];
      const { items } = await listJournals([
        reply(page([journal({ LineAmountTypes, JournalLines })])),
        reply(ORGANISATION),
      ]);
      expect(items[0]?.lines).toMatchObject([
        { side, amount: 10000, taxRateId: 'INPUT2', taxAmount: 2000 },
        { amount: 12000 },
      ]);
      expect(items[0]?.lines[1]).not.toHaveProperty('taxAmount');
    },
  );

  it('leaves out a line that moves no money', async () => {
    const blank = line(0, { IsBlank: true, AccountID: null });
    const { items } = await listJournals([
      reply(page([journal({ JournalLines: [blank, line(1), line(-1)] })])),
      reply(ORGANISATION),
    ]);
    expect(items[0]?.lines.map(({ side }) => side)).toEqual([
      'debit',
      'credit',
    ]);
  });

  it('reads nothing more for an empty page', async () => {
    const { items, sent } = await listJournals([reply(page([]))]);
    expect(items).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('refuses an amount that cannot be exact and a currency that is not a code', async () => {
    const inexact = await listJournals([
      reply(page([journal({ JournalLines: [line(1.234), line(-1.234)] })])),
      reply(ORGANISATION),
    ]);
    const inexactTax = await listJournals([
      reply(
        page([
          journal({ JournalLines: [line(1, { TaxAmount: 0.234 }), line(-1)] }),
        ]),
      ),
      reply(ORGANISATION),
    ]);
    const noCode = await listJournals([
      reply(page([journal()])),
      reply({ Organisations: [{ BaseCurrency: 'Dollars' }] }),
    ]);
    expect(
      [inexact, inexactTax, noCode].map(({ found }) => codeOf(found)),
    ).toEqual(['response_invalid', 'response_invalid', 'response_invalid']);
  });

  it('passes on a refused read of the organisation or of tracking', async () => {
    const tracked = line(1, {
      Tracking: [{ TrackingCategoryID: CATEGORY, Option: 'North' }],
    });
    const organisation = await listJournals([
      reply(page([journal()])),
      reply({ Title: 'Forbidden' }, 403),
    ]);
    const tracking = await listJournals([
      reply(page([journal({ JournalLines: [tracked, line(-1)] })])),
      reply(ORGANISATION),
      reply({ Title: 'Forbidden' }, 403),
    ]);
    expect([codeOf(organisation.found), codeOf(tracking.found)]).toEqual([
      'permission_denied',
      'permission_denied',
    ]);
  });

  it('reads a journal that gives no lines as one with none', async () => {
    const bare = Object.fromEntries(
      Object.entries(journal()).filter(([key]) => key !== 'JournalLines'),
    );
    const { items } = await listJournals([
      reply(page([bare])),
      reply(ORGANISATION),
    ]);
    expect(items[0]?.lines).toEqual([]);
  });

  it('gives a cursor for the next page', async () => {
    const { found } = await listJournals([
      reply(page([journal()], 2)),
      reply(ORGANISATION),
    ]);
    expect(found.ok && found.value.nextCursor).toEqual(expect.any(String));
  });

  it('reads one journal by its id', async () => {
    const { found, sent } = await getJournal(ID, [
      reply(page([journal()])),
      reply(ORGANISATION),
    ]);
    expect(sent[0]?.url).toBe(
      `https://api.xero.com/api.xro/2.0/ManualJournals/${ID}`,
    );
    expect(found.ok && found.value.memo).toBe('Opening balances');
  });

  it('does not find a deleted draft or a text that is not an id', async () => {
    const deleted = await getJournal(ID, [
      reply(page([journal({ Status: 'DELETED' })])),
      reply(ORGANISATION),
    ]);
    const notId = await getJournal('MJ-1', []);
    expect([codeOf(deleted.found), codeOf(notId.found)]).toEqual([
      'not_found',
      'not_found',
    ]);
    expect(notId.sent).toHaveLength(0);
  });
});
