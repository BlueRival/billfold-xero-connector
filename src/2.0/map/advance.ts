// Maps overpayments and prepayments from Xero: money that came in or went out before, or beyond,
// what was owed. It is a payment, and what is not used on a document yet is unallocated.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/overpayments and .../prepayments (Total,
//   RemainingCredit, Allocations, Status)
// - https://developer.xero.com/documentation/api/accounting/types (their types and statuses)
// UK demo company, 2026-12-26:
// - RemainingCredit is what is left after the documents it was used on and after what was paid back.
// - A list gives CurrencyRate for a foreign currency only; a read by id gives 1 for the base one.
// - The bank account is only on the bank transaction, which this does not read.
// - A payment that pays one back calls the same record AROVERPAYMENT, so both names of a type count.

import { CurrencyCode } from '@billfold/server';
import type { PaymentStatus } from '@billfold/server';
import { z } from 'zod';
import { LEFT_OUT, dateOf, minorOf, present, rateOf, timesOf } from './common';
import type { Mapped } from './common';
import type { Kind } from './payment';

const Advance = {
  Type: z.string(),
  Status: z.string(),
  Date: z.string(),
  Total: z.number(),
  RemainingCredit: z.number(),
  CurrencyCode,
  CurrencyRate: z.number().default(1),
  Reference: z.string().nullish(),
  UpdatedDateUTC: z.string().optional(),
  Contact: z.object({ ContactID: z.string() }),
  Allocations: z
    .array(
      z.object({
        Amount: z.number(),
        Date: z.string().optional(),
        Invoice: z.object({ InvoiceID: z.string() }),
        IsDeleted: z.boolean().optional(),
      }),
    )
    .readonly()
    .default([]),
};
export const OverpaymentSource = z.object({
  ...Advance,
  OverpaymentID: z.string(),
});
export const PrepaymentSource = z.object({
  ...Advance,
  PrepaymentID: z.string(),
});
/** An overpayment or a prepayment as Xero gives it. */
type Source = Readonly<
  Omit<z.infer<typeof OverpaymentSource>, 'OverpaymentID'>
>;

/** The document that a record of each type is used on. */
const PAID = new Map<string, Kind<never>['document']>([
  ['RECEIVE-OVERPAYMENT', 'invoice'],
  ['AROVERPAYMENT', 'invoice'],
  ['RECEIVE-PREPAYMENT', 'invoice'],
  ['ARPREPAYMENT', 'invoice'],
  ['SPEND-OVERPAYMENT', 'bill'],
  ['APOVERPAYMENT', 'bill'],
  ['SPEND-PREPAYMENT', 'bill'],
  ['APPREPAYMENT', 'bill'],
]);

const STATUSES: Readonly<Record<string, PaymentStatus>> = {
  AUTHORISED: 'posted',
  PAID: 'posted',
  VOIDED: 'void',
};

/** The documents that it was used on, without a use that was taken back. */
const allocationsOf = (
  { Allocations, CurrencyCode: currency }: Source,
  documentType: Kind<never>['document'],
) =>
  Allocations.filter(({ IsDeleted }) => IsDeleted !== true).map(
    ({ Amount, Date: date, Invoice }) =>
      present({
        documentType,
        documentId: Invoice.InvoiceID,
        amount: minorOf(Amount, currency),
        date: dateOf(date),
      }),
  );

/** The unified payment, left out when it is of the other kind. */
export function advanceFrom<R>(
  id: string,
  source: Source,
  kind: Kind<R>,
): Mapped<R> {
  const document = PAID.get(source.Type);
  if (document !== kind.document) {
    return document === undefined ? undefined : LEFT_OUT;
  }
  return kind.schema.safeParse({
    ...present({
      ...timesOf(source),
      date: dateOf(source.Date),
      reference: source.Reference,
    }),
    id,
    contactId: source.Contact.ContactID,
    status: STATUSES[source.Status],
    currency: source.CurrencyCode,
    exchangeRate: rateOf(source.CurrencyRate),
    amount: minorOf(source.Total, source.CurrencyCode),
    unallocated: minorOf(source.RemainingCredit, source.CurrencyCode),
    allocations: allocationsOf(source, document),
  }).data;
}
