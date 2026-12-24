// Reads the trial balance, the profit and loss and the balance sheet from Xero.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/reports (TrialBalance with date and
//   paymentsOnly; ProfitAndLoss with fromDate, toDate, standardLayout and paymentsOnly; "Set this to
//   true to get cash transactions only")
// Settled with demo company calls on 2026-12-20:
// - the trial balance folds the net income of every earlier fiscal year into the retained earnings
//   account, and shows the income and expense accounts for the current fiscal year only;
// - the profit and loss refuses a period of more than 365 days (400, ErrorNumber 10), which the
//   page does not state. A period that starts on 1970-01-01 is the exception: it may end on any day
//   and takes in every earlier transaction. A period that starts on 1900-01-01 gives only zeros;
// - the BalanceSheet report is for the end of the month of the date given, as the page says, so the
//   balance sheet is read from the trial balance of the day. At 2026-12-31 its asset, liability and
//   equity rows were those of the BalanceSheet report, and its income and expense rows came to the
//   Current Year Earnings row there;
// - AgedReceivablesByContact and AgedPayablesByContact require contactID, as the page says, so a
//   native aged report would be one call per contact. Core computes them instead.

import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  NativeBalances as Balances,
  NativeBalanceSheet as Sheet,
  NativeRequests,
  ReportHandlers,
  Result,
} from '@billfold/server/connector';
import type { RemoteId, ReportBasis } from '@billfold/server';
import { gainsSplit } from './currency-gains';
import { profitAndLossOf, sumOf } from './map/report';
import type { Balance } from './map/report';
import {
  balancesOf,
  basicsOf,
  basisOf,
  dayAfter,
  trialBalanceOn,
} from './report-calls';
import type { Asked, Basics } from './report-calls';

/** The first day of a profit and loss that takes in every earlier transaction. */
const FIRST_DAY = '1970-01-01';
const LONGEST_DAYS = 365;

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
  const period = { from, to, basis, operation };
  const balances = await gainsSplit(ctx, basics.value, {
    period,
    shown: lists.flat(),
  });
  return balances.ok ? ok(totalOf([balances.value])) : balances;
}

/** What Xero folded into retained earnings: the balances of every earlier fiscal year. */
interface Folded {
  readonly retainedId: RemoteId;
  readonly prior: readonly Balance[];
}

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
  readonly basics: Basics;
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
  const shown = await trialBalanceOn(ctx, basics.value, {
    ...day,
    date: day.asOf,
  });
  if (!shown.ok) {
    return shown;
  }
  const folded = await foldedOf(ctx, basics.value, day);
  return folded.ok
    ? ok({ basics: basics.value, shown: shown.value, folded: folded.value })
    : folded;
}

async function trialBalance(
  ctx: CallContext,
  request: NativeRequests['trial_balance'],
): Promise<Result<Balances>> {
  const operation = 'report.trial_balance';
  const closed = await closedOf(ctx, { ...request, operation });
  if (!closed.ok) {
    return closed;
  }
  const { basics, shown, folded } = closed.value;
  const { basis, fiscalYearStart } = request;
  const to = dayAfter(fiscalYearStart, -1);
  const prior = await gainsSplit(ctx, basics, {
    period: { from: FIRST_DAY, to, basis, operation },
    shown: folded.prior,
  });
  return prior.ok
    ? ok(unfold(shown, { ...folded, prior: prior.value }))
    : prior;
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
  const { shown, folded, basics } = closed.value;
  return ok(split(shown, folded, basics.chart.incomes));
}

export const reports: ReportHandlers = {
  trial_balance: trialBalance,
  profit_and_loss: profitAndLoss,
  balance_sheet: balanceSheet,
};
