// A unified payment or bill payment to the body of a create.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/payments (PUT Payments: "Provide only
//   one identifier object (Invoice, CreditNote, Prepayment, or Overpayment)"; Account by AccountID
//   or Code; Date as YYYY-MM-DD; Amount "in the currency of the Invoice"; CurrencyRate; Reference)
// - https://developer.xero.com/documentation/best-practices/data-integrity/multicurrency
//   (CurrencyRate is foreign currency per base currency, the inverse of the unified rate)
// A payment pays one document, so it carries the document of its one allocation. Xero takes the
// contact and the currency from that document; the create checks them before it sends this.

import { fromMinorUnits } from '@billfold/server';
import type { BillPaymentCreate, PaymentCreate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { Result } from '@billfold/server/connector';
import { currencyRateOf } from './common';
import type { Body } from './document-body';

export type PaymentWrite = PaymentCreate | BillPaymentCreate;

/** The body of the create of a payment of one document, or a refusal of an unknown currency. */
export function paymentBody(
  input: PaymentWrite,
  documentId: string,
): Result<Body> {
  const amount = fromMinorUnits(input.amount, input.currency);
  if (!amount.ok) {
    return amount;
  }
  const rate = currencyRateOf(input.exchangeRate);
  return ok({
    Invoice: { InvoiceID: documentId },
    ...(input.accountId === undefined
      ? {}
      : { Account: { AccountID: input.accountId } }),
    Date: input.date,
    Amount: Number(amount.value),
    ...(rate === undefined ? {} : { CurrencyRate: rate }),
    ...(input.reference === undefined ? {} : { Reference: input.reference }),
  });
}
