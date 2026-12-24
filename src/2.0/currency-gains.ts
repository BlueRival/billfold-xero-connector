// Splits the currency gains of a profit and loss between the accounts they belong to.
// Written from https://developer.xero.com/documentation/api/accounting/reports ("Multi-Currency
// System Accounts"). Settled with calls on a UK demo company on 2026-12-23:
// - its profit and loss has one row for the bank revaluations, the realised and the unrealised
//   currency gains together, with or without standardLayout and on both bases;
// - its trial balance has a row for each of the three accounts, with the balance since the start of
//   the financial year of the day. What they came to between two days was the amount of that one
//   row, to the cent, in each of seven periods, also in periods over several financial years;
// - the trial balance of a day before the first transaction has no account rows.

import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import type { ReportBasis } from '@billfold/server';
import { yearOf } from './map/fiscal-year';
import { GAINS_ROW, sumOf } from './map/report';
import type { Balance } from './map/report';
import { dayAfter, trialBalanceOn } from './report-calls';
import type { Basics } from './report-calls';

/** The days a report covers, and the call it is read for. */
interface Period {
  readonly from: string;
  readonly to: string;
  readonly basis: ReportBasis;
  readonly operation: string;
}

/** The rows of a profit and loss, and the period they are for. */
interface Shown {
  readonly period: Period;
  readonly shown: readonly Balance[];
}

// Xero rounds each trial balance on its own, and a year is read from two at most.
const ROUNDINGS_PER_YEAR = 2;

const isGroup = ({ accountId }: Balance): boolean => accountId === GAINS_ROW;

const opposite = ({ accountId, balance }: Balance): Balance => ({
  accountId,
  balance: 0 - balance,
});

/** The gains from the start of the period, or of the financial year if later, to the end. */
async function gainsOfYear(
  ctx: CallContext,
  basics: Basics,
  { from, to, basis, operation }: Period,
): Promise<Result<readonly Balance[] | undefined>> {
  const isGain = ({ accountId }: Balance): boolean =>
    basics.chart.gains.has(accountId);
  const end = await trialBalanceOn(ctx, basics, { date: to, basis, operation });
  if (!end.ok) {
    return end;
  }
  if (end.value.length === 0) {
    return ok(undefined);
  }
  if (yearOf(to, basics.yearStart) >= from) {
    return ok(end.value.filter(isGain));
  }
  const date = dayAfter(from, -1);
  const before = await trialBalanceOn(ctx, basics, { date, basis, operation });
  return before.ok
    ? ok([...end.value, ...before.value.map(opposite)].filter(isGain))
    : before;
}

/** The gains of each financial year in the period, the last year first. */
async function gainsByYear(
  ctx: CallContext,
  basics: Basics,
  period: Period,
): Promise<Result<readonly (readonly Balance[])[]>> {
  const years: (readonly Balance[])[] = [];
  let { to } = period;
  while (to >= period.from) {
    const year = await gainsOfYear(ctx, basics, { ...period, to });
    if (!year.ok) {
      return year;
    }
    if (year.value === undefined) {
      break;
    }
    years.push(year.value);
    to = dayAfter(yearOf(to, basics.yearStart), -1);
  }
  return ok(years);
}

/**
 * The balances, with the row that holds every currency gain replaced by the balances of its
 * accounts. Reads nothing when there is no such row.
 */
export async function gainsSplit(
  ctx: CallContext,
  basics: Basics,
  { period, shown }: Shown,
): Promise<Result<readonly Balance[]>> {
  const group = shown.filter(isGroup);
  if (group.length === 0) {
    return ok(shown);
  }
  const years = await gainsByYear(ctx, basics, period);
  if (!years.ok) {
    return years;
  }
  const gains = years.value.flat();
  const difference = Math.abs(sumOf(group) - sumOf(gains));
  return difference > years.value.length * ROUNDINGS_PER_YEAR
    ? err(createError('response_invalid'))
    : ok([...shown.filter(entry => !isGroup(entry)), ...gains]);
}
