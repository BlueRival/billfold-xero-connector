import { LocalDate } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { reports } from '../../../../connectors/xero/src/2.0/reports';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the Organisation, Accounts, TrialBalance and ProfitAndLoss answers of a demo company
// call, 2026-12-20, with invented ids and amounts.
const SALES = 'a1000000-0000-4000-8000-000000000001';
const RENT = 'a1000000-0000-4000-8000-000000000002';
const CASH = 'a1000000-0000-4000-8000-000000000003';
const RETAINED = 'a1000000-0000-4000-8000-000000000004';

const ORGANISATION = reply({ Organisations: [{ BaseCurrency: 'USD' }] });

const account = (id: string, Class: string, SystemAccount?: string) => ({
  AccountID: id,
  Class,
  ...(SystemAccount === undefined ? {} : { SystemAccount }),
});

const CHART = [
  account(SALES, 'REVENUE'),
  account(RENT, 'EXPENSE'),
  account(CASH, 'ASSET'),
  account(RETAINED, 'EQUITY', 'RETAINEDEARNINGS'),
];
const accounts = (list: readonly JsonValue[] = CHART) =>
  reply({ Accounts: [...list] });

/** A cell of an account row: every cell carries the account, and an amount may carry dates. */
const cell = (id: string, Value: string, dates: readonly JsonValue[] = []) => ({
  Value,
  Attributes: [{ Value: id, Id: 'account' }, ...dates],
});

// As on the retained earnings row of a demo company trial balance: the start may be empty.
const DATES = [
  { Value: '', Id: 'fromDate' },
  { Value: '12/31/2025', Id: 'toDate' },
];

const row = (id: string, values: readonly string[]) => ({
  RowType: 'Row',
  Cells: [cell(id, 'Name'), ...values.map(value => cell(id, value, DATES))],
});

const summary = (values: readonly string[]) => ({
  RowType: 'SummaryRow',
  Cells: values.map(Value => ({ Value })),
});

const report = (header: readonly string[], rows: readonly JsonValue[]) =>
  reply({
    Reports: [
      {
        ReportID: 'Report',
        Rows: [
          { RowType: 'Header', Cells: header.map(Value => ({ Value })) },
          { RowType: 'Section', Title: 'Accounts', Rows: [...rows] },
          {
            RowType: 'Section',
            Title: '',
            Rows: [
              { RowType: 'Row', Cells: [{ Value: 'Net' }, { Value: '1' }] },
            ],
          },
        ],
      },
    ],
  });

/** A trial balance: debit and credit for the month, then for the year to date. */
const trial = (rows: readonly (readonly [string, string, string])[]) =>
  report(
    ['Account', 'Debit', 'Credit', 'YTD Debit', 'YTD Credit'],
    [
      ...rows.map(([id, debit, credit]) => row(id, ['', '', debit, credit])),
      summary(['Total', '', '', '1', '1']),
    ],
  );

/** A profit and loss with one column, shown as it reads. */
const profit = (rows: readonly (readonly [string, string])[]) =>
  report(
    ['', '30 Nov 26'],
    [...rows.map(([id, amount]) => row(id, [amount])), summary(['Total', '1'])],
  );

const day = (text: string): LocalDate => LocalDate.parse(text);

async function trialOf(
  replies: Parameters<typeof mockHttp>[0],
  { basis = 'accrual', fiscalYearStart = '2026-01-01' } = {},
) {
  const { http, sent } = mockHttp(replies);
  const found = await reports.trial_balance?.(callContext(http), {
    kind: 'trial_balance',
    asOf: day('2026-11-30'),
    fiscalYearStart: day(fiscalYearStart),
    basis: basis === 'cash' ? 'cash' : 'accrual',
  });
  return { found: found?.ok === true ? found.value : found?.error.code, sent };
}

async function profitOf(
  replies: Parameters<typeof mockHttp>[0],
  { basis = 'accrual', from = '2026-01-01', to = '2026-11-30' } = {},
) {
  const { http, sent } = mockHttp(replies);
  const found = await reports.profit_and_loss?.(callContext(http), {
    kind: 'profit_and_loss',
    from: day(from),
    to: day(to),
    basis: basis === 'cash' ? 'cash' : 'accrual',
  });
  return { found: found?.ok === true ? found.value : found?.error.code, sent };
}

const balance = (accountId: string, amount: number) => ({
  accountId,
  balance: amount,
});

describe('the Xero profit and loss', () => {
  it('gives revenue as a credit and the other accounts as shown', async () => {
    const { found, sent } = await profitOf([
      ORGANISATION,
      accounts(),
      profit([
        [SALES, '1250.50'],
        [RENT, '300.00'],
      ]),
    ]);
    expect(found).toEqual({
      balances: [balance(SALES, -125_050), balance(RENT, 30_000)],
    });
    expect(sent.map(({ url }) => url.split('/').at(-1))).toEqual([
      'Organisation',
      'Accounts',
      'ProfitAndLoss',
    ]);
    expect(sent[2]?.query).toEqual({
      fromDate: '2026-01-01',
      toDate: '2026-11-30',
      standardLayout: 'true',
    });
    expect(sent[2]?.operation).toBe('report.profit_and_loss');
  });

  it('asks for cash transactions only on the cash basis', async () => {
    const { sent } = await profitOf(
      [ORGANISATION, accounts(), profit([[RENT, '1.00']])],
      { basis: 'cash' },
    );
    expect(sent[2]?.query).toEqual(
      expect.objectContaining({ paymentsOnly: 'true' }),
    );
  });

  it('reads a period longer than 365 days in windows and adds them up', async () => {
    const { found, sent } = await profitOf(
      [
        ORGANISATION,
        accounts(),
        profit([[RENT, '1.00']]),
        profit([
          [RENT, '2.00'],
          [SALES, '5.00'],
        ]),
      ],
      { from: '2025-01-01', to: '2026-11-30' },
    );
    expect(found).toEqual({
      balances: [balance(RENT, 300), balance(SALES, -500)],
    });
    expect(sent.slice(2).map(({ query }) => query)).toEqual([
      { fromDate: '2025-01-01', toDate: '2026-01-01', standardLayout: 'true' },
      { fromDate: '2026-01-02', toDate: '2026-11-30', standardLayout: 'true' },
    ]);
  });

  it('leaves out accounts whose balance is zero', async () => {
    const { found } = await profitOf([
      ORGANISATION,
      accounts(),
      profit([
        [SALES, '0.00'],
        [RENT, '-4.00'],
      ]),
    ]);
    expect(found).toEqual({ balances: [balance(RENT, -400)] });
  });

  it('refuses an amount that is not money', async () => {
    const { found } = await profitOf([
      ORGANISATION,
      accounts(),
      profit([[RENT, '1.005']]),
    ]);
    expect(found).toBe('response_invalid');
  });

  it('refuses an empty account id, though other attributes may be empty', async () => {
    const { found } = await profitOf([
      ORGANISATION,
      accounts(),
      profit([['', '1.00']]),
    ]);
    expect(found).toBe('response_invalid');
  });

  it('refuses a report with more columns than it asked for', async () => {
    const { found } = await profitOf([
      ORGANISATION,
      accounts(),
      report(['', 'Nov', 'Oct'], [row(RENT, ['1.00', '2.00'])]),
    ]);
    expect(found).toBe('response_invalid');
  });

  it('passes on a refusal of the first call and of a later window', async () => {
    const first = await profitOf([reply({}, 401)]);
    const later = await profitOf(
      [ORGANISATION, accounts(), profit([[RENT, '1.00']]), reply({}, 401)],
      { from: '2025-01-01', to: '2026-11-30' },
    );
    expect([first.found, later.found]).toEqual([
      'auth_required',
      'auth_required',
    ]);
  });
});

describe('the Xero trial balance', () => {
  it('moves the income of earlier years out of retained earnings', async () => {
    const { found, sent } = await trialOf([
      ORGANISATION,
      accounts(),
      trial([
        [SALES, '', '100.00'],
        [CASH, '150.00', ''],
        [RETAINED, '', '50.00'],
      ]),
      profit([
        [SALES, '80.00'],
        [RENT, '30.00'],
      ]),
    ]);
    expect(found).toEqual({
      balances: [
        balance(SALES, -18_000),
        balance(CASH, 15_000),
        balance(RENT, 3000),
      ],
    });
    expect(sent.slice(2).map(({ query }) => query)).toEqual([
      { date: '2026-11-30' },
      { fromDate: '1970-01-01', toDate: '2025-12-31', standardLayout: 'true' },
    ]);
    expect(sent[2]?.url).toMatch(/\/Reports\/TrialBalance$/);
    expect(sent.map(({ operation }) => operation)).toEqual(
      Array.from({ length: 4 }, () => 'report.trial_balance'),
    );
  });

  it('gives retained earnings the opposite of the income it did not show', async () => {
    const { found } = await trialOf([
      ORGANISATION,
      accounts(),
      trial([[CASH, '20.00', '']]),
      profit([[SALES, '20.00']]),
    ]);
    expect(found).toEqual({
      balances: [
        balance(CASH, 2000),
        balance(RETAINED, 2000),
        balance(SALES, -2000),
      ],
    });
  });

  it('reads both reports on the cash basis', async () => {
    const { sent } = await trialOf(
      [ORGANISATION, accounts(), trial([]), profit([])],
      { basis: 'cash' },
    );
    expect(sent.slice(2).map(({ query }) => query?.['paymentsOnly'])).toEqual([
      'true',
      'true',
    ]);
  });

  it('reads no earlier years when the fiscal year starts on the first day', async () => {
    const { found, sent } = await trialOf(
      [ORGANISATION, accounts(), trial([[CASH, '1.00', '0.25']])],
      { fiscalYearStart: '1970-01-01' },
    );
    expect(found).toEqual({ balances: [balance(CASH, 75)] });
    expect(sent).toHaveLength(3);
  });

  it('refuses a chart without exactly one retained earnings account', async () => {
    const none = await trialOf([
      ORGANISATION,
      accounts(CHART.slice(0, 3)),
      trial([]),
      profit([]),
    ]);
    const two = await trialOf([
      ORGANISATION,
      accounts([...CHART, account(CASH, 'EQUITY', 'RETAINEDEARNINGS')]),
      trial([]),
      profit([]),
    ]);
    expect([none.found, two.found]).toEqual([
      'response_invalid',
      'response_invalid',
    ]);
  });

  it('passes on a refusal of any call', async () => {
    const replies = [ORGANISATION, accounts(), trial([]), profit([])];
    const found = await Promise.all(
      replies.map(
        async (_, at) =>
          (await trialOf([...replies.slice(0, at), reply({}, 401)])).found,
      ),
    );
    expect(found).toEqual(Array.from(replies, () => 'auth_required'));
  });

  it('refuses a row without the year to date columns', async () => {
    const { found } = await trialOf([
      ORGANISATION,
      accounts(),
      report(['Account', 'Debit', 'Credit'], [row(CASH, ['1.00', ''])]),
      profit([]),
    ]);
    expect(found).toBe('response_invalid');
  });
});

async function sheetOf(
  replies: Parameters<typeof mockHttp>[0],
  { basis = 'accrual', fiscalYearStart = '2026-01-01' } = {},
) {
  const { http, sent } = mockHttp(replies);
  const found = await reports.balance_sheet?.(callContext(http), {
    kind: 'balance_sheet',
    asOf: day('2026-11-30'),
    fiscalYearStart: day(fiscalYearStart),
    basis: basis === 'cash' ? 'cash' : 'accrual',
  });
  return { found: found?.ok === true ? found.value : found?.error.code, sent };
}

describe('the Xero balance sheet', () => {
  it('splits the earnings of earlier years and of this year from the accounts', async () => {
    const { found, sent } = await sheetOf([
      ORGANISATION,
      accounts(),
      trial([
        [SALES, '', '100.00'],
        [RENT, '30.00', ''],
        [CASH, '150.00', ''],
        [RETAINED, '', '80.00'],
      ]),
      profit([[SALES, '80.00']]),
    ]);
    expect(found).toEqual({
      balances: [balance(CASH, 15_000)],
      retainedEarnings: 8000,
      currentYearEarnings: 7000,
    });
    expect(sent.slice(2).map(({ query }) => query)).toEqual([
      { date: '2026-11-30' },
      { fromDate: '1970-01-01', toDate: '2025-12-31', standardLayout: 'true' },
    ]);
    expect(sent[2]?.url).toMatch(/\/Reports\/TrialBalance$/);
    expect(sent.map(({ operation }) => operation)).toEqual(
      Array.from({ length: 4 }, () => 'report.balance_sheet'),
    );
  });

  it('keeps what was posted to retained earnings itself', async () => {
    const posted = await sheetOf([
      ORGANISATION,
      accounts(),
      trial([
        [CASH, '100.00', ''],
        [RETAINED, '', '100.00'],
      ]),
      profit([[SALES, '80.00']]),
    ]);
    const missing = await sheetOf([
      ORGANISATION,
      accounts(),
      trial([[CASH, '20.00', '']]),
      profit([[SALES, '20.00']]),
    ]);
    expect([posted.found, missing.found]).toEqual([
      {
        balances: [balance(CASH, 10_000), balance(RETAINED, -2000)],
        retainedEarnings: 8000,
        currentYearEarnings: 0,
      },
      {
        balances: [balance(CASH, 2000), balance(RETAINED, 2000)],
        retainedEarnings: 2000,
        currentYearEarnings: 0,
      },
    ]);
  });

  it('reads both reports on the cash basis', async () => {
    const { sent } = await sheetOf(
      [ORGANISATION, accounts(), trial([]), profit([])],
      { basis: 'cash' },
    );
    expect(sent.slice(2).map(({ query }) => query?.['paymentsOnly'])).toEqual([
      'true',
      'true',
    ]);
  });

  it('reads no earlier years when the fiscal year starts on the first day', async () => {
    const { found, sent } = await sheetOf(
      [ORGANISATION, accounts(), trial([[RENT, '5.00', '']])],
      { fiscalYearStart: '1970-01-01' },
    );
    expect(found).toEqual({
      balances: [],
      retainedEarnings: 0,
      currentYearEarnings: -500,
    });
    expect(sent).toHaveLength(3);
  });

  it('refuses a chart without a retained earnings account', async () => {
    const { found } = await sheetOf([
      ORGANISATION,
      accounts(CHART.slice(0, 3)),
      trial([]),
      profit([]),
    ]);
    expect(found).toBe('response_invalid');
  });

  it('passes on a refusal of any call', async () => {
    const replies = [ORGANISATION, accounts(), trial([]), profit([])];
    const found = await Promise.all(
      replies.map(
        async (_, at) =>
          (await sheetOf([...replies.slice(0, at), reply({}, 401)])).found,
      ),
    );
    expect(found).toEqual(Array.from(replies, () => 'auth_required'));
  });
});
