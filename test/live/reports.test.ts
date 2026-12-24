// Checks what Xero does not document about long profit and loss periods: a period that starts on
// 1970-01-01 may be longer than 365 days and takes in every earlier transaction. The balance sheet
// reads the net income of the earlier fiscal years in one such call; the profit and loss reads the
// same years in periods of at most 365 days. Only reads.

import { LocalDate } from '@billfold/server';
import type { Connection, StatementRow } from '@billfold/server';
import { beforeAll, expect, test } from 'vitest';
import { Env, open } from './open';

const FIRST_DAY = LocalDate.parse('1970-01-01');

/** The first day of the financial year that a day is in. */
const yearStart = (day: LocalDate, month: number, date: number): LocalDate => {
  const monthDay = [month, date]
    .map(part => String(part).padStart(2, '0'))
    .join('-');
  const year = Number(day.slice(0, 4)) - (day.slice(5) < monthDay ? 1 : 0);
  return LocalDate.parse(`${String(year)}-${monthDay}`);
};

const dayBefore = (date: LocalDate): LocalDate =>
  LocalDate.parse(
    new Date(new Date(`${date}T00:00:00Z`).getTime() - 86_400_000)
      .toISOString()
      .slice(0, 10),
  );

const retainedOf = (rows: readonly StatementRow[]): number =>
  rows
    .filter(row => row.section === 'retained_earnings' && row.kind !== 'total')
    .reduce((sum, row) => sum + (row.amounts[0] ?? 0), 0);

let connection: Connection;

beforeAll(async () => {
  connection = await open(Env.parse(process.env));
});

test('a profit and loss from 1970-01-01 gives what periods of 365 days add up to', async () => {
  const company = await connection.company.get();
  if (!company.ok) {
    throw new Error('the company could not be read');
  }
  const today = LocalDate.parse(new Date().toISOString().slice(0, 10));
  const { fiscalYearStartMonth, fiscalYearStartDay } = company.value;
  const start = yearStart(today, fiscalYearStartMonth, fiscalYearStartDay);
  const sheet = await connection.reports.balanceSheet({
    asOf: today,
    basis: 'accrual',
  });
  // More than 365 days, so the profit and loss is read in periods.
  const profit = await connection.reports.profitAndLoss({
    from: FIRST_DAY,
    to: dayBefore(start),
    basis: 'accrual',
  });
  if (!sheet.ok) {
    throw new Error(`the balance sheet failed: ${sheet.error.code}`);
  }
  if (!profit.ok) {
    throw new Error(`the profit and loss failed: ${profit.error.code}`);
  }
  // A company without earlier years would prove nothing.
  expect(profit.value.netIncome[0]).not.toBe(0);
  expect(retainedOf(sheet.value.rows)).toEqual(profit.value.netIncome[0]);
});

/** The amount of each account in the profit and loss. */
async function profitByAccount(
  from: LocalDate,
  to: LocalDate,
): Promise<ReadonlyMap<string, number>> {
  const profit = await connection.reports.profitAndLoss({
    from,
    to,
    basis: 'accrual',
  });
  if (!profit.ok) {
    throw new Error(`the profit and loss failed: ${profit.error.code}`);
  }
  return new Map(
    profit.value.rows.flatMap((row): (readonly [string, number])[] =>
      row.accountId === undefined ? [] : [[row.accountId, row.amounts[0] ?? 0]],
    ),
  );
}

const listed = (
  amounts: ReadonlyMap<string, number>,
): readonly (readonly [string, number])[] =>
  [...amounts]
    .filter(([, amount]) => amount !== 0)
    .toSorted(([a], [b]) => a.localeCompare(b));

// Outside the US Xero shows all currency gains in one row, which the connector splits with the
// trial balances of other days for each of these periods.
test('two parts of a period add up to the whole for each account', async () => {
  const today = LocalDate.parse(new Date().toISOString().slice(0, 10));
  const start = LocalDate.parse(
    `${String(Number(today.slice(0, 4)) - 3)}-01-01`,
  );
  const middle = LocalDate.parse(`${today.slice(0, 4)}-01-31`);
  const next = LocalDate.parse(`${today.slice(0, 4)}-02-01`);
  const whole = await profitByAccount(start, today);
  const first = await profitByAccount(start, middle);
  const second = await profitByAccount(next, today);
  const added = new Map(first);
  for (const [id, amount] of second) {
    added.set(id, (added.get(id) ?? 0) + amount);
  }
  expect(whole.size).toBeGreaterThan(0);
  expect(listed(added)).toEqual(listed(whole));
});
