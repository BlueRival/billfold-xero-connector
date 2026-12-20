// Reads the trial balance, the profit and loss and the balance sheet from Xero.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/reports (TrialBalance with date and
//   paymentsOnly; ProfitAndLoss with fromDate, toDate, standardLayout and paymentsOnly; "Set this to
//   true to get cash transactions only")
// - https://developer.xero.com/documentation/api/accounting/accounts (Class, and the SystemAccount
//   RETAINEDEARNINGS)
// - https://developer.xero.com/documentation/api/accounting/organisation (BaseCurrency)
// Settled with demo company calls on 2026-12-20:
// - the trial balance folds the net income of every earlier fiscal year into the retained earnings
//   account, and shows the income and expense accounts for the current fiscal year only;
// - the profit and loss refuses a period of more than 365 days (400, ErrorNumber 10), which the
//   page does not state. A period that starts on 1970-01-01 is the exception: it may end on any day
//   and takes in every earlier transaction. A period that starts on 1900-01-01 gives only zeros;
// - archived accounts are listed by Accounts, so the chart holds every account a report names;
// - the BalanceSheet report is for the end of the month of the date given, as the page says, so the
//   balance sheet is read from the trial balance of the day. At 2026-12-31 its asset, liability and
//   equity rows were those of the BalanceSheet report, and its income and expense rows came to the
//   Current Year Earnings row there;
// - AgedReceivablesByContact and AgedPayablesByContact require contactID, as the page says, so a
//   native aged report would be one call per contact. Core computes them instead.

import { createError, err, ok } from 'billfold/connector';
import type {
  CallContext,
  NativeBalances as Balances,
  NativeBalanceSheet as Sheet,
  NativeRequests,
  ReportHandlers,
  Result,
} from 'billfold/connector';
import { RemoteId } from 'billfold';
import type { CurrencyCode, ReportBasis } from 'billfold';
import { z } from 'zod';
import { classify } from './classify';
import { currencyOf } from './currency';
import { profitAndLossOf, ReportLines, trialBalanceOf } from './map/report';
import type { Balance, Line } from './map/report';
import { readOf } from './request';

/** The first day of a profit and loss that takes in every earlier transaction. */
const FIRST_DAY = '1970-01-01';
const LONGEST_DAYS = 365;
const DAY_MS = 86_400_000;

const dayAfter = (date: string, days: number): string =>
  new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

/** The accounts of the chart that a report needs to know about. */
interface Chart {
  /** The accounts of the class REVENUE, which the profit and loss shows as positive for a credit. */
  readonly credits: ReadonlySet<RemoteId>;
  /** The accounts of the classes REVENUE and EXPENSE, which a fiscal year closes. */
  readonly incomes: ReadonlySet<RemoteId>;
  /** The one retained earnings account, or nothing when there is not exactly one. */
  readonly retainedId: RemoteId | undefined;
}

const ChartAnswer = z
  .object({
    Accounts: z.array(
      z.object({
        AccountID: RemoteId,
        Class: z.string().optional(),
        SystemAccount: z.string().optional(),
      }),
    ),
  })
  .transform(({ Accounts }): Chart => {
    const retained = Accounts.filter(
      ({ SystemAccount }) => SystemAccount === 'RETAINEDEARNINGS',
    );
    const ofClass = (...classes: readonly string[]): Set<RemoteId> =>
      new Set(
        Accounts.filter(({ Class = '' }) => classes.includes(Class)).map(
          ({ AccountID }) => AccountID,
        ),
      );
    return {
      credits: ofClass('REVENUE'),
      incomes: ofClass('REVENUE', 'EXPENSE'),
      retainedId: retained.length === 1 ? retained[0]?.AccountID : undefined,
    };
  });

/** What every report reads before the report itself. */
interface Basics {
  readonly currency: CurrencyCode;
  readonly chart: Chart;
}

async function basicsOf(
  ctx: CallContext,
  operation: string,
): Promise<Result<Basics>> {
  const currency = await currencyOf(ctx, operation);
  if (!currency.ok) {
    return currency;
  }
  const request = readOf(ctx, { path: 'Accounts', operation });
  const chart = await ctx.http.json(request, ChartAnswer, classify);
  return chart.ok
    ? ok({ currency: currency.value, chart: chart.value.value })
    : chart;
}

/** One report to read, and how to map it. */
interface Asked {
  readonly path: string;
  readonly operation: string;
  readonly query: Readonly<Record<string, string>>;
  readonly map: (lines: readonly Line[]) => readonly Balance[] | undefined;
}

/** The balances of one report, or `response_invalid` when they could not be read. */
async function balancesOf(
  ctx: CallContext,
  { path, operation, query, map }: Asked,
): Promise<Result<readonly Balance[]>> {
  const request = readOf(ctx, { path: `Reports/${path}`, operation, query });
  const found = await ctx.http.json(request, ReportLines, classify);
  if (!found.ok) {
    return found;
  }
  const balances = map(found.value.value);
  return balances === undefined
    ? err(createError('response_invalid'))
    : ok(balances);
}

const basisOf = (basis: ReportBasis): Readonly<Record<string, string>> =>
  basis === 'cash' ? { paymentsOnly: 'true' } : {};

/** One period of the profit and loss, read as it is laid out by default. */
interface Period {
  readonly from: string;
  readonly to: string;
  readonly basis: ReportBasis;
}

const profitAsked = (
  operation: string,
  { currency, chart }: Basics,
  { from, to, basis }: Period,
): Asked => ({
  path: 'ProfitAndLoss',
  operation,
  query: {
    fromDate: from,
    toDate: to,
    standardLayout: 'true',
    ...basisOf(basis),
  },
  map: lines => profitAndLossOf(lines, currency, chart.credits),
});

/** The periods of at most 365 days that together cover the period asked for. */
function windowsOf({ from, to, basis }: Period): readonly Period[] {
  const windows: Period[] = [];
  let start = from;
  while (start <= to) {
    const longest = dayAfter(start, LONGEST_DAYS);
    const end = longest < to ? longest : to;
    windows.push({ from: start, to: end, basis });
    start = dayAfter(end, 1);
  }
  return windows;
}

/** The balances added up per account, without the zeros. */
function totalOf(lists: readonly (readonly Balance[])[]): Balances {
  const totals = new Map<RemoteId, number>();
  for (const { accountId, balance } of lists.flat()) {
    totals.set(accountId, (totals.get(accountId) ?? 0) + balance);
  }
  return {
    balances: [...totals]
      .filter(([, balance]) => balance !== 0)
      .map(([accountId, balance]) => ({ accountId, balance })),
  };
}

async function profitAndLoss(
  ctx: CallContext,
  { from, to, basis }: NativeRequests['profit_and_loss'],
): Promise<Result<Balances>> {
  const operation = 'report.profit_and_loss';
  const basics = await basicsOf(ctx, operation);
  if (!basics.ok) {
    return basics;
  }
  const lists: (readonly Balance[])[] = [];
  // In order, one after the other, so the limiter sees one call at a time.
  for (const period of windowsOf({ from, to, basis })) {
    const found = await balancesOf(
      ctx,
      profitAsked(operation, basics.value, period),
    );
    if (!found.ok) {
      return found;
    }
    lists.push(found.value);
  }
  return ok(totalOf(lists));
}

/** What Xero folded into retained earnings: the balances of every earlier fiscal year. */
interface Folded {
  readonly retainedId: RemoteId;
  readonly prior: readonly Balance[];
}

const sumOf = (balances: readonly Balance[]): number =>
  balances.reduce((sum, { balance }) => sum + balance, 0);

/** The trial balance with the earlier years moved out of retained earnings and back to their accounts. */
const unfold = (
  shown: readonly Balance[],
  { retainedId, prior }: Folded,
): Balances =>
  totalOf([
    shown,
    [{ accountId: retainedId, balance: 0 - sumOf(prior) }],
    prior,
  ]);

/** The accounts without the net income of any fiscal year, and that net income apart. */
function split(
  shown: readonly Balance[],
  { retainedId, prior }: Folded,
  incomes: ReadonlySet<RemoteId>,
): Sheet {
  // A net income is the credit balance of the income and expense accounts together.
  const priorIncome = 0 - sumOf(prior);
  const isIncome = ({ accountId }: Balance): boolean => incomes.has(accountId);
  const accounts = totalOf([
    shown.filter(entry => !isIncome(entry)),
    [{ accountId: retainedId, balance: priorIncome }],
  ]);
  return {
    ...accounts,
    retainedEarnings: priorIncome,
    currentYearEarnings: 0 - sumOf(shown.filter(isIncome)),
  };
}

/** One report of one day, and the call it is read for. */
type Day = NativeRequests['trial_balance' | 'balance_sheet'] & {
  readonly operation: string;
};

/** What Xero folded into retained earnings before the fiscal year starts. */
async function foldedOf(
  ctx: CallContext,
  basics: Basics,
  { basis, fiscalYearStart, operation }: Day,
): Promise<Result<Folded>> {
  const { retainedId } = basics.chart;
  if (retainedId === undefined) {
    return err(createError('response_invalid'));
  }
  if (fiscalYearStart <= FIRST_DAY) {
    return ok({ retainedId, prior: [] });
  }
  const period = { from: FIRST_DAY, to: dayAfter(fiscalYearStart, -1), basis };
  const prior = await balancesOf(ctx, profitAsked(operation, basics, period));
  return prior.ok ? ok({ retainedId, prior: prior.value }) : prior;
}

/** What a report of one day is made from. */
interface Closed {
  readonly chart: Chart;
  /** The trial balance of the day, as Xero shows it. */
  readonly shown: readonly Balance[];
  readonly folded: Folded;
}

/** The trial balance of the day and what Xero folded into retained earnings before it. */
async function closedOf(ctx: CallContext, day: Day): Promise<Result<Closed>> {
  const basics = await basicsOf(ctx, day.operation);
  if (!basics.ok) {
    return basics;
  }
  const { currency, chart } = basics.value;
  const shown = await balancesOf(ctx, {
    path: 'TrialBalance',
    operation: day.operation,
    query: { date: day.asOf, ...basisOf(day.basis) },
    map: lines => trialBalanceOf(lines, currency),
  });
  if (!shown.ok) {
    return shown;
  }
  const folded = await foldedOf(ctx, basics.value, day);
  return folded.ok
    ? ok({ chart, shown: shown.value, folded: folded.value })
    : folded;
}

async function trialBalance(
  ctx: CallContext,
  request: NativeRequests['trial_balance'],
): Promise<Result<Balances>> {
  const closed = await closedOf(ctx, {
    ...request,
    operation: 'report.trial_balance',
  });
  return closed.ok
    ? ok(unfold(closed.value.shown, closed.value.folded))
    : closed;
}

async function balanceSheet(
  ctx: CallContext,
  request: NativeRequests['balance_sheet'],
): Promise<Result<Sheet>> {
  const closed = await closedOf(ctx, {
    ...request,
    operation: 'report.balance_sheet',
  });
  if (!closed.ok) {
    return closed;
  }
  const { shown, folded, chart } = closed.value;
  return ok(split(shown, folded, chart.incomes));
}

export const reports: ReportHandlers = {
  trial_balance: trialBalance,
  profit_and_loss: profitAndLoss,
  balance_sheet: balanceSheet,
};
