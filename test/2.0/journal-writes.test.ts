import {
  CurrencyCode,
  JournalEntryCreate,
  JournalEntryUpdate,
  RemoteId,
} from '@billfold/server';
import type { HttpResponse, JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { journalEntries } from '../../../../connectors/xero/src/2.0/journal';
import { journalBody } from '../../../../connectors/xero/src/2.0/map/journal-body';
import { callContext, mockHttp, reply } from '../mock';

// Bodies and answers shaped as sandbox calls of 2026-12-20 (billfold#120), with invented values.
const ID = RemoteId.parse('91000000-0000-4000-8000-000000000001');
const CASH = 'a1000000-0000-4000-8000-000000000001';
const SALES = 'a1000000-0000-4000-8000-000000000002';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const answer = (fields: Fields = {}) => ({
  ManualJournals: [
    {
      Date: MIDNIGHT,
      Status: 'DRAFT',
      LineAmountTypes: 'NoTax',
      UpdatedDateUTC: MIDNIGHT,
      ManualJournalID: ID,
      Narration: 'Accrual',
      JournalLines: [
        { LineAmount: 5, AccountID: CASH, Tracking: [] },
        { LineAmount: -5, AccountID: SALES, Tracking: [] },
      ],
      ...fields,
    },
  ],
});

const organisation = (currency = 'USD') =>
  reply({ Organisations: [{ Name: 'Demo', BaseCurrency: currency }] });
const account = (id: string) => reply({ Accounts: [{ AccountID: id }] });
const NAMED = [account(CASH), account(SALES)];
const NONE = reply({ Elements: [] }, 404);
const REFUSED = reply({ ErrorNumber: 10, Type: 'ValidationException' }, 400);

const ENTRY = JournalEntryCreate.parse({
  date: '2026-01-01',
  currency: 'USD',
  memo: 'Accrual',
  lines: [
    { accountId: CASH, side: 'debit', amount: 500, tracking: [] },
    { accountId: SALES, side: 'credit', amount: 500, tracking: [] },
  ],
  post: false,
});

const codeOf = (found: {
  readonly ok: boolean;
  readonly error?: { readonly code: string };
}) => (found.ok ? 'ok' : found.error?.code);

const writer = <T>(method: T | undefined): T => {
  if (method === undefined) {
    throw new Error('The adapter does not write journal entries.');
  }
  return method;
};

const handlers = () => ({
  create: writer(journalEntries.create?.bind(journalEntries)),
  update: writer(journalEntries.update?.bind(journalEntries)),
  voided: writer(journalEntries.void?.bind(journalEntries)),
  deleted: writer(journalEntries.delete?.bind(journalEntries)),
});

const run = (replies: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(replies);
  return { ctx: callContext(http), sent, ...handlers() };
};

describe('writes of Xero manual journals', () => {
  it('creates a draft whose lines carry a sign for their side and leave out what is not given', async () => {
    const { ctx, sent, create } = run([
      organisation(),
      ...NAMED,
      reply(answer()),
    ]);
    const created = await create(ctx, ENTRY);
    expect(codeOf(created)).toBe('ok');
    expect(sent.at(-1)?.method).toBe('PUT');
    expect(sent.at(-1)?.body).toEqual({
      kind: 'json',
      value: {
        ManualJournals: [
          {
            Narration: 'Accrual',
            Date: '2026-01-01',
            Status: 'DRAFT',
            LineAmountTypes: 'NoTax',
            JournalLines: [
              { LineAmount: 5, AccountID: CASH, Tracking: [] },
              { LineAmount: -5, AccountID: SALES, Tracking: [] },
            ],
          },
        ],
      },
    });
  });

  it('refuses a currency other than the home currency at its field, and writes nothing', async () => {
    const { ctx, sent, create } = run([organisation('EUR')]);
    const created = await create(ctx, ENTRY);
    expect(created.ok ? [] : created.error.issues).toEqual([
      {
        path: 'currency',
        message:
          'A journal entry must be in the home currency of the company, EUR.',
      },
    ]);
    expect(sent).toHaveLength(1);
  });

  it('refuses an account that is not there at its line, and writes nothing', async () => {
    const { ctx, sent, create } = run([organisation(), account(CASH), NONE]);
    const created = await create(ctx, ENTRY);
    expect(created.ok ? [] : created.error.issues?.[0]?.path).toBe(
      'lines.1.accountId',
    );
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET']);
  });

  it('passes on a refused read of the organisation', async () => {
    const { ctx, create } = run([reply({ Title: 'Forbidden' }, 403)]);
    expect(codeOf(await create(ctx, ENTRY))).toBe('permission_denied');
  });

  it('refuses a currency whose minor unit is not known', async () => {
    const odd = JournalEntryCreate.parse({ ...ENTRY, currency: 'ZZZ' });
    const { ctx, sent, create } = run([organisation('ZZZ'), ...NAMED]);
    expect(codeOf(await create(ctx, odd))).toBe('validation_failed');
    expect(sent).toHaveLength(3);
  });

  it('passes on a refused read of tracking that the answer needs', async () => {
    const named = {
      LineAmount: 5,
      AccountID: CASH,
      Tracking: [{ TrackingCategoryID: CASH, Option: 'North' }],
    };
    const { ctx, create } = run([
      organisation(),
      ...NAMED,
      reply(answer({ JournalLines: [named, named] })),
      reply({ Title: 'Forbidden' }, 403),
    ]);
    expect(codeOf(await create(ctx, ENTRY))).toBe('permission_denied');
  });

  it('changes only the status when that is all that changes', async () => {
    const { ctx, sent, update } = run([
      reply(answer()),
      organisation(),
      reply(answer({ Status: 'POSTED' })),
    ]);
    const changed = await update(
      ctx,
      ID,
      JournalEntryUpdate.parse({ post: true }),
      {},
    );
    expect(changed.ok && changed.value.status).toBe('posted');
    expect(sent.at(-1)?.url).toBe(
      `https://api.xero.com/api.xro/2.0/ManualJournals/${ID}`,
    );
    expect(sent.at(-1)?.body).toEqual({
      kind: 'json',
      value: { ManualJournals: [{ Status: 'POSTED' }] },
    });
  });

  it('does not change, void or delete a journal that is not there', async () => {
    const { ctx, sent, update, voided, deleted } = run([NONE, NONE, NONE]);
    const changes = JournalEntryUpdate.parse({ memo: 'Later' });
    expect([
      codeOf(await update(ctx, ID, changes, {})),
      codeOf(await voided(ctx, ID, {})),
      codeOf(await deleted(ctx, ID, {})),
    ]).toEqual(['not_found', 'not_found', 'not_found']);
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET']);
  });

  it('passes on the refusal of a void of a draft and of a delete of a posted journal', async () => {
    const posted = reply(answer({ Status: 'POSTED' }));
    const { ctx, voided, deleted } = run([
      reply(answer()),
      organisation(),
      REFUSED,
      posted,
      organisation(),
      REFUSED,
    ]);
    expect([
      codeOf(await voided(ctx, ID, {})),
      codeOf(await deleted(ctx, ID, {})),
    ]).toEqual(['rejected', 'rejected']);
  });

  it('answers a deleted draft as done', async () => {
    const { ctx, sent, deleted } = run([
      reply(answer()),
      organisation(),
      reply(answer({ Status: 'DELETED' })),
    ]);
    expect(codeOf(await deleted(ctx, ID, {}))).toBe('ok');
    expect(sent.at(-1)?.body).toEqual({
      kind: 'json',
      value: { ManualJournals: [{ Status: 'DELETED' }] },
    });
  });
});

const USD = CurrencyCode.parse('USD');

describe('the body of a Xero manual journal', () => {
  // Under the default, NoTax, Xero refused a taxed line and read OUTPUT back as NONE (#129).
  it('posts taxed lines exclusive of tax, with the no-tax type on the others', () => {
    const body = journalBody(
      JournalEntryUpdate.parse({
        lines: [
          {
            accountId: CASH,
            side: 'debit',
            amount: 1200,
            taxRateId: 'OUTPUT',
            tracking: [],
          },
          {
            accountId: SALES,
            side: 'credit',
            amount: 1000,
            taxRateId: 'OUTPUT2',
            taxAmount: 200,
            tracking: [],
          },
          { accountId: CASH, side: 'debit', amount: 500, tracking: [] },
          { accountId: CASH, side: 'credit', amount: 500, tracking: [] },
        ],
      }),
      USD,
    );
    expect(body).toEqual({
      ok: true,
      value: {
        LineAmountTypes: 'Exclusive',
        JournalLines: [
          { LineAmount: 12, AccountID: CASH, TaxType: 'OUTPUT', Tracking: [] },
          {
            LineAmount: -10,
            AccountID: SALES,
            TaxType: 'OUTPUT2',
            TaxAmount: -2,
            Tracking: [],
          },
          { LineAmount: 5, AccountID: CASH, TaxType: 'NONE', Tracking: [] },
          { LineAmount: -5, AccountID: CASH, TaxType: 'NONE', Tracking: [] },
        ],
      },
    });
  });

  it('leaves the tax of the lines alone when the change names no lines', () => {
    const body = journalBody(JournalEntryUpdate.parse({ memo: 'Fix' }), USD);
    expect(body).toEqual({ ok: true, value: { Narration: 'Fix' } });
  });
});
