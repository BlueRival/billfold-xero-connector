// Maps payments of invoices and bills from Xero.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/payments ("Amount: The amount of the
//   payment in the currency of the Invoice the payment was made against")
// - https://developer.xero.com/documentation/api/accounting/types (payment types and statuses)
// A payment of an invoice (ACCRECPAYMENT) is money from a customer and one of a bill (ACCPAYPAYMENT)
// money to a vendor; each pays the one document it was made against, in full. Refunds of credit
// notes, prepayments and overpayments are other payment types, which ./refund maps.
// ./advance maps overpayments and prepayments themselves.
// The contact and the currency are those of the document. A deleted payment is void.

import { CurrencyCode } from '@billfold/server';
import type { PaymentStatus } from '@billfold/server';
import { z } from 'zod';
import { LEFT_OUT, dateOf, moneyIn, present, rateOf, timesOf } from './common';
import type { Mapped } from './common';

export const PaymentSource = z.object({
  PaymentID: z.string(),
  PaymentType: z.string(),
  Status: z.string(),
  Date: z.string(),
  Amount: z.number(),
  CurrencyRate: z.number().optional(),
  Reference: z.string().nullish(),
  UpdatedDateUTC: z.string().optional(),
  Account: z.object({ AccountID: z.string() }).optional(),
  Invoice: z
    .object({
      InvoiceID: z.string(),
      CurrencyCode: z.string(),
      Contact: z.object({ ContactID: z.string() }),
    })
    .optional(),
});
/** A payment as Xero gives it. */
type Source = z.infer<typeof PaymentSource>;

export const PAYMENT_STATUSES: Readonly<Record<string, PaymentStatus>> = {
  AUTHORISED: 'posted',
  DELETED: 'void',
};

/** How a payment of one kind is mapped. */
export interface Kind<R> {
  /** The PaymentType that marks the kind, for example ACCRECPAYMENT. */
  readonly type: string;
  /** The unified type of the document it pays. */
  readonly document: 'invoice' | 'bill';
  readonly schema: z.ZodType<R>;
}

/** The fields of the payment itself, without those Xero gives no value. */
export const fieldsOf = (source: Omit<Source, 'Invoice'>): object =>
  present({
    id: source.PaymentID,
    ...timesOf(source),
    date: dateOf(source.Date),
    exchangeRate: rateOf(source.CurrencyRate),
    accountId: source.Account?.AccountID,
    reference: source.Reference,
  });

/** The unified payment, left out when it is of another kind. */
export function paymentFrom<R>(source: Source, kind: Kind<R>): Mapped<R> {
  if (source.PaymentType !== kind.type) {
    return LEFT_OUT;
  }
  const currency = CurrencyCode.safeParse(source.Invoice?.CurrencyCode);
  if (source.Invoice === undefined || !currency.success) {
    return undefined;
  }
  const amount = moneyIn(currency.data)(source.Amount);
  return kind.schema.safeParse({
    ...fieldsOf(source),
    contactId: source.Invoice.Contact.ContactID,
    status: PAYMENT_STATUSES[source.Status],
    currency: currency.data,
    amount,
    unallocated: 0,
    allocations: [
      {
        documentType: kind.document,
        documentId: source.Invoice.InvoiceID,
        amount,
      },
    ],
  }).data;
}
