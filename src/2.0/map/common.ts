// What every mapping from Xero needs.
// Written from https://developer.xero.com/documentation/api/accounting/types (status codes of
// accounts, contacts, tax rates and tracking) and
// https://developer.xero.com/documentation/best-practices/data-integrity/multicurrency ("The units
// of CurrencyRate are always [Foreign Currency] PER [Base Currency]"), so the unified exchange
// rate, home currency per foreign currency, is its inverse.

import { toMinorUnits } from '@billfold/server';
import type { CurrencyCode, RecordStatus } from '@billfold/server';
import { instantFrom } from '../dates';

/** Marks a record that has no unified equivalent. Lists leave it out; a read answers not_found. */
export const LEFT_OUT = 'left_out';

/** A mapped record, a record left out, or nothing when a value of the record cannot be mapped. */
export type Mapped<R> = R | typeof LEFT_OUT | undefined;

/** The same fields without those that have no value, since an optional field is left out. */
export const present = (fields: object): object =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) => value !== undefined && value !== null && value !== '',
    ),
  );

// DELETED, PENDING and GDPRREQUEST records have no unified equivalent.
const STATUSES: Readonly<Record<string, RecordStatus>> = {
  ACTIVE: 'active',
  ARCHIVED: 'archived',
};

/** The unified status, or nothing when the record is to be left out. */
export const statusOf = (status: string): RecordStatus | undefined =>
  STATUSES[status];

/** When a record was made and last changed, as far as Xero says. */
export const timesOf = (record: {
  readonly CreatedDateUTC?: string | undefined;
  readonly UpdatedDateUTC?: string | undefined;
}): object =>
  present({
    createdAt: instantFrom(record.CreatedDateUTC ?? ''),
    updatedAt: instantFrom(record.UpdatedDateUTC ?? ''),
  });

/** A number from Xero as a decimal string. */
export const decimal = (value: number | undefined): string | undefined =>
  value === undefined ? undefined : String(value);

/** A date of the API as a calendar date. */
export const dateOf = (text: string | null | undefined): string | undefined =>
  instantFrom(text ?? '')?.slice(0, 10);

/** A decimal number without the zeros at its end, and without a point that nothing follows. */
function shortest(number: string): string {
  const [whole = '', fraction = ''] = number.split('.');
  let end = fraction.length;
  while (fraction.endsWith('0', end)) {
    end -= 1;
  }
  return end === 0 ? whole : `${whole}.${fraction.slice(0, end)}`;
}

/** Home currency per foreign currency, to ten places at most. */
export function rateOf(currencyRate: number | undefined): string | undefined {
  return currencyRate === undefined
    ? undefined
    : shortest((1 / currencyRate).toFixed(10));
}

/** A unified rate as the API takes it: foreign currency per home currency. */
export const currencyRateOf = (rate: string | undefined): number | undefined =>
  rate === undefined ? undefined : 1 / Number(rate);

/** An amount in minor units. One that cannot be exact is NaN, which the unified schema refuses. */
export function minorOf(value: number, currency: CurrencyCode): number {
  const minor = toMinorUnits(String(value), currency);
  return minor.ok ? minor.value : Number.NaN;
}

/** The same for an amount that may be left out. */
export type Money = (value: number | undefined) => number | undefined;

export const moneyIn =
  (currency: CurrencyCode): Money =>
  value =>
    value === undefined ? undefined : minorOf(value, currency);
