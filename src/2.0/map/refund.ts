// Maps refunds from Xero: payments that pay back a credit note, an overpayment or a prepayment.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/types (Payment Types: the six that say
//   "Refund")
// - https://developer.xero.com/documentation/api/accounting/payments (the answer to a create names
//   what is paid back as CreditNote, Overpayment or Prepayment)
// UK demo company, 2026-12-27: a list and a read by id name it as `Invoice`, with its own id as
// InvoiceID, whichever of the three it is.

import { CurrencyCode } from '@billfold/server';
import { z } from 'zod';
import { LEFT_OUT, moneyIn } from './common';
import type { Mapped } from './common';
import { PAYMENT_STATUSES, PaymentSource, fieldsOf } from './payment';

const Party = {
  CurrencyCode,
  Contact: z.object({ ContactID: z.string() }),
};
/** What a refund pays back, with its id under one name. */
export const RefundSource = PaymentSource.extend({
  Invoice: z
    .object({ InvoiceID: z.string(), ...Party })
    .transform(({ InvoiceID: id, ...party }) => ({ id, ...party }))
    .readonly()
    .optional(),
  CreditNote: z
    .object({ CreditNoteID: z.string(), ...Party })
    .transform(({ CreditNoteID: id, ...party }) => ({ id, ...party }))
    .readonly()
    .optional(),
  Overpayment: z
    .object({ OverpaymentID: z.string(), ...Party })
    .transform(({ OverpaymentID: id, ...party }) => ({ id, ...party }))
    .readonly()
    .optional(),
  Prepayment: z
    .object({ PrepaymentID: z.string(), ...Party })
    .transform(({ PrepaymentID: id, ...party }) => ({ id, ...party }))
    .readonly()
    .optional(),
});
/** A refund as Xero gives it. */
type Source = z.infer<typeof RefundSource>;

/** One side of the business: to whom or from whom the money goes back. */
export interface RefundSide<R> {
  /** How the payment types of this side start. */
  readonly prefix: 'AR' | 'AP';
  readonly credit: 'credit_note' | 'vendor_credit';
  readonly advance: 'payment' | 'bill_payment';
  readonly schema: z.ZodType<R>;
}

const CREDIT = 'CREDITPAYMENT';
const OVERPAYMENT = 'OVERPAYMENTPAYMENT';
const PREPAYMENT = 'PREPAYMENTPAYMENT';

/** The payment types that are refunds of one side. */
export const refundTypes = ({
  prefix,
}: Pick<RefundSide<never>, 'prefix'>): readonly string[] =>
  [CREDIT, OVERPAYMENT, PREPAYMENT].map(kind => `${prefix}${kind}`);

/** What each type pays back: its unified type, and what comes before its id. */
const targetOf = <R>(
  type: string,
  { prefix, credit, advance }: RefundSide<R>,
) =>
  new Map([
    [`${prefix}${CREDIT}`, { documentType: credit, before: '' }],
    [
      `${prefix}${OVERPAYMENT}`,
      { documentType: advance, before: 'overpayment:' },
    ],
    [
      `${prefix}${PREPAYMENT}`,
      { documentType: advance, before: 'prepayment:' },
    ],
  ]).get(type);

/** The unified refund, left out when it is a payment of another type. */
export function refundFrom<R>(source: Source, side: RefundSide<R>): Mapped<R> {
  const target = targetOf(source.PaymentType, side);
  if (target === undefined) {
    return LEFT_OUT;
  }
  const { Invoice, CreditNote, Overpayment, Prepayment } = source;
  const back = Invoice ?? CreditNote ?? Overpayment ?? Prepayment;
  if (back === undefined) {
    return undefined;
  }
  const amount = moneyIn(back.CurrencyCode)(source.Amount);
  const { documentType, before } = target;
  return side.schema.safeParse({
    ...fieldsOf(source),
    contactId: back.Contact.ContactID,
    status: PAYMENT_STATUSES[source.Status],
    currency: back.CurrencyCode,
    amount,
    unallocated: 0,
    allocations: [{ documentType, documentId: `${before}${back.id}`, amount }],
  }).data;
}
