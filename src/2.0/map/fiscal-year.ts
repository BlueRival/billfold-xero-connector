// The financial year of the organisation.
// Written from https://developer.xero.com/documentation/api/accounting/organisation:
// FinancialYearEndMonth is 1 to 12, and FinancialYearEndDay a "Calendar day e.g. 0-31". The year
// starts the day after it ends; a day of 0, or past the end of its month, is read as the last day
// of that month.

import { z } from 'zod';

/** The fields of the Organisation that say when its financial year ends. */
export const YearEnd = {
  FinancialYearEndDay: z.int().min(0).max(31),
  FinancialYearEndMonth: z.int().min(1).max(12),
};

/** The day of the calendar a financial year starts on. */
export interface YearStart {
  readonly month: number;
  readonly day: number;
}

// A year with no 29 February, so that a year that ends on the last day of February starts on 1 March.
const PLAIN_YEAR = 2001;

/** The day a financial year starts, from the month and day it ends. */
export function yearStartOf(endMonth: number, endDay: number): YearStart {
  const monthEnd = new Date(Date.UTC(PLAIN_YEAR, endMonth, 0)).getUTCDate();
  const lastDay = endDay === 0 || endDay > monthEnd ? monthEnd : endDay;
  const start = new Date(Date.UTC(PLAIN_YEAR, endMonth - 1, lastDay + 1));
  return { month: start.getUTCMonth() + 1, day: start.getUTCDate() };
}

/** The first day of the financial year that the date is in. */
export function yearOf(date: string, { month, day }: YearStart): string {
  const year = Number(date.slice(0, 4));
  const startIn = (inYear: number): string =>
    new Date(Date.UTC(inYear, month - 1, day)).toISOString().slice(0, 10);
  const start = startIn(year);
  return start <= date ? start : startIn(year - 1);
}
