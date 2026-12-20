// Reads the trial balance and the profit and loss from Xero.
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
// - archived accounts are listed by Accounts, so the chart holds every account a report names.

import { createError, err, ok } from 'billfold/connector';
import type {
  CallContext,
  NativeBalances as Balances,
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
    return {
      credits: new Set(
        Accounts.filter(({ Class }) => Class === 'REVENUE').map(
          ({ AccountID }) => AccountID,
        ),
      ),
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

/** The trial balance with the earlier years moved out of retained earnings and back to their accounts. */
function unfold(
  shown: readonly Balance[],
  { retainedId, prior }: Folded,
): Balances {
  const folded = prior.reduce((sum, { balance }) => sum + balance, 0);
  const shownIds = new Set(shown.map(({ accountId }) => accountId));
  const retained = shownIds.has(retainedId)
    ? []
    : [{ accountId: retainedId, balance: 0 }];
  const moved = [...shown, ...retained].map(({ accountId, balance }) => ({
    accountId,
    balance: accountId === retainedId ? balance - folded : balance,
  }));
  return totalOf([moved, prior]);
}

/** What Xero folded into retained earnings before the fiscal year starts. */
async function foldedOf(
  ctx: CallContext,
  basics: Basics,
  { basis, fiscalYearStart }: NativeRequests['trial_balance'],
): Promise<Result<Folded>> {
  const { retainedId } = basics.chart;
  if (retainedId === undefined) {
    return err(createError('response_invalid'));
  }
  if (fiscalYearStart <= FIRST_DAY) {
    return ok({ retainedId, prior: [] });
  }
  const period = { from: FIRST_DAY, to: dayAfter(fiscalYearStart, -1), basis };
  const prior = await balancesOf(
    ctx,
    profitAsked('report.trial_balance', basics, period),
  );
  return prior.ok ? ok({ retainedId, prior: prior.value }) : prior;
}

async function trialBalance(
  ctx: CallContext,
  request: NativeRequests['trial_balance'],
): Promise<Result<Balances>> {
  const operation = 'report.trial_balance';
  const basics = await basicsOf(ctx, operation);
  if (!basics.ok) {
    return basics;
  }
  const { currency } = basics.value;
  const shown = await balancesOf(ctx, {
    path: 'TrialBalance',
    operation,
    query: { date: request.asOf, ...basisOf(request.basis) },
    map: lines => trialBalanceOf(lines, currency),
  });
  if (!shown.ok) {
    return shown;
  }
  const folded = await foldedOf(ctx, basics.value, request);
  return folded.ok ? ok(unfold(shown.value, folded.value)) : folded;
}

export const reports: ReportHandlers = {
  trial_balance: trialBalance,
  profit_and_loss: profitAndLoss,
};
