import { LocalDate } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { reports } from '../../../../connectors/xero/src/2.0/reports';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the Organisation, Accounts, TrialBalance and ProfitAndLoss answers of a demo company
// call, 2026-12-20, with invented ids and amounts.
export const SALES = 'a1000000-0000-4000-8000-000000000001';
export const RENT = 'a1000000-0000-4000-8000-000000000002';
export const CASH = 'a1000000-0000-4000-8000-000000000003';
export const RETAINED = 'a1000000-0000-4000-8000-000000000004';

/** An organisation whose financial year ends on the day given. */
export const organisation = (month: number, dayOfMonth: number) =>
  reply({
    Organisations: [
      {
        BaseCurrency: 'USD',
        FinancialYearEndMonth: month,
        FinancialYearEndDay: dayOfMonth,
      },
    ],
  });

export const ORGANISATION = organisation(12, 31);

export const account = (id: string, Class: string, SystemAccount?: string) => ({
  AccountID: id,
  Class,
  ...(SystemAccount === undefined ? {} : { SystemAccount }),
});

export const CHART = [
  account(SALES, 'REVENUE'),
  account(RENT, 'EXPENSE'),
  account(CASH, 'ASSET'),
  account(RETAINED, 'EQUITY', 'RETAINEDEARNINGS'),
];
export const accounts = (list: readonly JsonValue[] = CHART) =>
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

export const row = (id: string, values: readonly string[]) => ({
  RowType: 'Row',
  Cells: [cell(id, 'Name'), ...values.map(value => cell(id, value, DATES))],
});

const summary = (values: readonly string[]) => ({
  RowType: 'SummaryRow',
  Cells: values.map(Value => ({ Value })),
});

export const report = (header: readonly string[], rows: readonly JsonValue[]) =>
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
export const trial = (rows: readonly (readonly [string, string, string])[]) =>
  report(
    ['Account', 'Debit', 'Credit', 'YTD Debit', 'YTD Credit'],
    [
      ...rows.map(([id, debit, credit]) => row(id, ['', '', debit, credit])),
      summary(['Total', '', '', '1', '1']),
    ],
  );

/** A profit and loss with one column, shown as it reads. */
export const profit = (rows: readonly (readonly [string, string])[]) =>
  report(
    ['', '30 Nov 26'],
    [...rows.map(([id, amount]) => row(id, [amount])), summary(['Total', '1'])],
  );

export const day = (text: string): LocalDate => LocalDate.parse(text);

export async function trialOf(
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

export async function profitOf(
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

export const balance = (accountId: string, amount: number) => ({
  accountId,
  balance: amount,
});
