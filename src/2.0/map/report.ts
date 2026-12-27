// Maps the TrialBalance and ProfitAndLoss reports to the balance of each account.
// Written from https://developer.xero.com/documentation/api/accounting/reports and settled with
// demo company calls on 2026-12-20:
// - a report is a list of rows: a Header, then Sections whose Rows are of type Row or SummaryRow;
// - the row of an account carries its AccountID in the Attributes of its cells, with the Id
//   "account". A row without one, such as Gross Profit, only sums. The amount cells may also
//   carry the attributes fromDate and toDate, and fromDate may be empty (the retained earnings
//   row of a trial balance, 2026-12-20); they are not read;
// - the trial balance has the cells Account, Debit, Credit, YTD Debit and YTD Credit, each amount a
//   decimal text or empty. The YTD columns hold the balance on the day; the others cover the month;
// - the profit and loss, without periods, has the cells Account and the amount, positive for a
//   credit on an account of the class REVENUE and for a debit on any other;
// - in most regions the profit and loss has one row for all currency gains, "Foreign Currency Gains
//   and Losses", whose Value is FXGROUPID in place of an AccountID ("Multi-Currency System Accounts"
//   on the page), with a gain shown as negative. currency-gains.ts splits it. The trial balance
//   has a row for each of those accounts (UK demo company, 2026-12-23).

import { RemoteId, toMinorUnits } from '@billfold/server';
import type { CurrencyCode } from '@billfold/server';
import type { NativeBalance } from '@billfold/server/connector';
import { z } from 'zod';

// The account attribute, read as the one id it holds, or another attribute, read as nothing.
const Attribute = z.union([
  z
    .object({ Id: z.literal('account'), Value: RemoteId })
    .transform(({ Value }): readonly RemoteId[] => [Value]),
  z
    .object({
      Id: z.string().refine(id => id !== 'account'),
      Value: z.string(),
    })
    .transform((): readonly RemoteId[] => []),
]);

const Cell = z
  .object({
    Value: z.string().default(''),
    Attributes: z
      .array(Attribute)
      .readonly()
      .default([])
      .transform((ids): readonly RemoteId[] => ids.flat()),
  })
  .readonly();

const Row = z
  .object({ RowType: z.string(), Cells: z.array(Cell).readonly().default([]) })
  .readonly();

const Section = z
  .object({ Rows: z.array(Row).readonly().default([]) })
  .readonly();

/** Stands in place of an account id on the row that holds every currency gain. */
export const GAINS_ROW = RemoteId.parse('FXGROUPID');

/** The balance of one account, positive for a debit. */
export type Balance = NativeBalance;

/** What the balances come to together. */
export const sumOf = (balances: readonly Balance[]): number =>
  balances.reduce((sum, { balance }) => sum + balance, 0);

/** The row of one account: its id and the texts of the cells after the first. */
export interface Line {
  readonly accountId: RemoteId;
  readonly amounts: readonly string[];
}

/** The line of a row that is about an account; no line for any other row. */
function linesOf({ RowType, Cells }: z.infer<typeof Row>): readonly Line[] {
  const accountId = Cells.slice(0, 1)
    .flatMap(({ Attributes }) => Attributes)
    .at(0);
  return RowType !== 'Row' || accountId === undefined
    ? []
    : [{ accountId, amounts: Cells.slice(1).map(({ Value }) => Value) }];
}

/** The answer of a report call, which holds the one report asked for, read as its account rows. */
export const ReportLines = z
  .object({
    Reports: z
      .array(z.object({ Rows: z.array(Section).readonly() }).readonly())
      .length(1)
      .readonly(),
  })
  .readonly()
  .transform(({ Reports }): readonly Line[] =>
    Reports.flatMap(({ Rows }) => Rows)
      .flatMap(section => section.Rows)
      .flatMap(linesOf),
  );

/** An amount in minor units; an empty cell is zero. Nothing when it cannot be exact. */
function minorOf(text: string, currency: CurrencyCode): number | undefined {
  const minor = toMinorUnits(text === '' ? '0' : text, currency);
  return minor.ok ? minor.value : undefined;
}

/** The balances, or nothing when one of them could not be read. */
function allOf(
  drafts: readonly (Balance | undefined)[],
): readonly Balance[] | undefined {
  const found = drafts.flatMap(draft => (draft === undefined ? [] : [draft]));
  return found.length === drafts.length ? found : undefined;
}

/** The balance of each account on the day: its year to date debit less its credit. */
export function trialBalanceOf(
  lines: readonly Line[],
  currency: CurrencyCode,
): readonly Balance[] | undefined {
  return allOf(
    lines.map(({ accountId, amounts }) => {
      const [, , debit = '', credit = ''] = amounts;
      const owed = minorOf(debit, currency);
      const owing = minorOf(credit, currency);
      return amounts.length !== 4 || owed === undefined || owing === undefined
        ? undefined
        : { accountId, balance: owed - owing };
    }),
  );
}

/** The balance of each account for the period, with revenue turned to a credit. */
export function profitAndLossOf(
  lines: readonly Line[],
  currency: CurrencyCode,
  credits: ReadonlySet<RemoteId>,
): readonly Balance[] | undefined {
  return allOf(
    lines.map(({ accountId, amounts }) => {
      const [amount = ''] = amounts;
      const shown = minorOf(amount, currency);
      return amounts.length !== 1 || shown === undefined
        ? undefined
        : { accountId, balance: credits.has(accountId) ? 0 - shown : shown };
    }),
  );
}
