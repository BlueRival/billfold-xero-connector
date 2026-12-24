// Checks what Xero does not document about long profit and loss periods: a period that starts on
// 1970-01-01 may be longer than 365 days and takes in every earlier transaction. The balance sheet
// reads the net income of the earlier fiscal years in one such call; the profit and loss reads the
// same years in periods of at most 365 days. Only reads.

import { LocalDate } from '@billfold/server';
import type { Connection, StatementRow } from '@billfold/server';
import { beforeAll, expect, test } from 'vitest';
import { fiscalYearStart } from '../../../src/reports/ledger';
import { Env, open } from './open';

const FIRST_DAY = LocalDate.parse('1970-01-01');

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
  const start = fiscalYearStart(
    today,
    fiscalYearStartMonth,
    fiscalYearStartDay,
  );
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
