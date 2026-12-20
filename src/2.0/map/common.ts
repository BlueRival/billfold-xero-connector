// What every mapping from Xero needs.
// Written from https://developer.xero.com/documentation/api/accounting/types (status codes of
// accounts, contacts, tax rates and tracking).

import type { RecordStatus } from 'billfold';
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
