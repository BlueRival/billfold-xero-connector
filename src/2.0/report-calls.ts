// Reads one report, and what every report needs before it.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/reports (TrialBalance with date;
//   "Set this to true to get cash transactions only", paymentsOnly)
// - https://developer.xero.com/documentation/api/accounting/accounts (Class, and the SystemAccounts
//   RETAINEDEARNINGS, BANKCURRENCYGAIN, REALISEDCURRENCYGAIN and UNREALISEDCURRENCYGAIN)
// - https://developer.xero.com/documentation/api/accounting/organisation (BaseCurrency)
// Settled with a demo company call on 2026-12-20: archived accounts are listed by Accounts, so the
// chart holds every account a report names.

import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { CurrencyCode, RemoteId } from '@billfold/server';
import type { ReportBasis } from '@billfold/server';
import { z } from 'zod';
import { YearEnd, yearStartOf } from './map/fiscal-year';
import type { YearStart } from './map/fiscal-year';
import { ReportLines, trialBalanceOf } from './map/report';
import type { Balance, Line } from './map/report';
import { readOf } from './request';

const DAY_MS = 86_400_000;

/** The date that many days after the one given. */
export const dayAfter = (date: string, days: number): string =>
  new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

/** The accounts of the chart that a report needs to know about. */
interface Chart {
  /** The accounts that Xero posts currency gains and losses to. */
  readonly gains: ReadonlySet<RemoteId>;
  /** The accounts of the class REVENUE, which the profit and loss shows as positive for a credit. */
  readonly credits: ReadonlySet<RemoteId>;
  /** The accounts of the classes REVENUE and EXPENSE, which a fiscal year closes. */
  readonly incomes: ReadonlySet<RemoteId>;
  /** The one retained earnings account, or nothing when there is not exactly one. */
  readonly retainedId: RemoteId | undefined;
}

const GAINS: readonly string[] = [
  'BANKCURRENCYGAIN',
  'REALISEDCURRENCYGAIN',
  'UNREALISEDCURRENCYGAIN',
];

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
      gains: new Set(
        Accounts.filter(({ SystemAccount = '' }) =>
          GAINS.includes(SystemAccount),
        ).map(({ AccountID }) => AccountID),
      ),
      credits: ofClass('REVENUE'),
      incomes: ofClass('REVENUE', 'EXPENSE'),
      retainedId: retained.length === 1 ? retained[0]?.AccountID : undefined,
    };
  });

const OrganisationAnswer = z.object({
  Organisations: z.tuple([
    z.object({ BaseCurrency: CurrencyCode, ...YearEnd }),
  ]),
});

/** What every report reads before the report itself. */
export interface Basics {
  readonly currency: CurrencyCode;
  readonly yearStart: YearStart;
  readonly chart: Chart;
}

export async function basicsOf(
  ctx: CallContext,
  operation: string,
): Promise<Result<Basics>> {
  const found = await ctx.http.json(
    readOf(ctx, { path: 'Organisation', operation }),
    OrganisationAnswer,
  );
  if (!found.ok) {
    return found;
  }
  const [organisation] = found.value.value.Organisations;
  const chart = await ctx.http.json(
    readOf(ctx, { path: 'Accounts', operation }),
    ChartAnswer,
  );
  return chart.ok
    ? ok({
        currency: organisation.BaseCurrency,
        yearStart: yearStartOf(
          organisation.FinancialYearEndMonth,
          organisation.FinancialYearEndDay,
        ),
        chart: chart.value.value,
      })
    : chart;
}

/** One report to read, and how to map it. */
export interface Asked {
  readonly path: string;
  readonly operation: string;
  readonly query: Readonly<Record<string, string>>;
  readonly map: (lines: readonly Line[]) => readonly Balance[] | undefined;
}

/** The balances of one report, or `response_invalid` when they could not be read. */
export async function balancesOf(
  ctx: CallContext,
  { path, operation, query, map }: Asked,
): Promise<Result<readonly Balance[]>> {
  const request = readOf(ctx, { path: `Reports/${path}`, operation, query });
  const found = await ctx.http.json(request, ReportLines);
  if (!found.ok) {
    return found;
  }
  const balances = map(found.value.value);
  return balances === undefined
    ? err(createError('response_invalid'))
    : ok(balances);
}

export const basisOf = (
  basis: ReportBasis,
): Readonly<Record<string, string>> =>
  basis === 'cash' ? { paymentsOnly: 'true' } : {};

/** The trial balance of one day, and the call it is read for. */
export interface TrialDay {
  readonly date: string;
  readonly basis: ReportBasis;
  readonly operation: string;
}

/** The balance of each account on the day, as Xero shows it. */
export async function trialBalanceOn(
  ctx: CallContext,
  { currency }: Basics,
  { date, basis, operation }: TrialDay,
): Promise<Result<readonly Balance[]>> {
  return await balancesOf(ctx, {
    path: 'TrialBalance',
    operation,
    query: { date, ...basisOf(basis) },
    map: lines => trialBalanceOf(lines, currency),
  });
}
