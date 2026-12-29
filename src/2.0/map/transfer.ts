// Reads a transfer between two bank accounts from Xero, and writes a new one.
// Written from https://developer.xero.com/documentation/api/accounting/banktransfers
// A transfer names no currency. Amount is what leaves the first account, in its currency.

import { Transfer, fromMinorUnits } from '@billfold/server';
import type { TransferCreate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { Result } from '@billfold/server/connector';
import { z } from 'zod';
import type { Body } from './body';
import { given } from './body';
import { LEFT_OUT, dateOf, minorOf, present, timesOf } from './common';
import type { Mapped } from './common';

const Side = z.object({ AccountID: z.string() });

export const TransferSource = z
  .object({
    BankTransferID: z.string(),
    FromBankAccount: Side,
    ToBankAccount: Side,
    ToBankTransactionID: z.string(),
    Amount: z.number(),
    Date: z.string(),
    Reference: z.string().optional(),
    // The answer to a create has none.
    CreatedDateUTC: z.string().optional(),
    Status: z.string(),
  })
  .readonly();
export type TransferSource = z.infer<typeof TransferSource>;

/** The currency of each bank account, by its id. */
export type Currencies = ReadonlyMap<string, string>;

/** What came into the second account of each transfer, by the id of that bank transaction. */
export type Receipts = ReadonlyMap<string, number>;

/** Whether the two accounts have different currencies. */
export const isExchange = (
  { FromBankAccount: from, ToBankAccount: to }: TransferSource,
  currencies: Currencies,
): boolean => currencies.get(from.AccountID) !== currencies.get(to.AccountID);

/** The amount in minor units with its currency, or nothing when either is missing. */
function moneyOf(value: number | undefined, code: string | undefined) {
  const currency = Transfer.unwrap().shape.currency.safeParse(code);
  return currency.success && value !== undefined
    ? { amount: minorOf(value, currency.data), currency: currency.data }
    : undefined;
}

/** What came into the second account, when that has another currency. */
const receivedOf = (
  source: TransferSource,
  currencies: Currencies,
  receipts: Receipts,
) =>
  isExchange(source, currencies)
    ? {
        received: moneyOf(
          receipts.get(source.ToBankTransactionID),
          currencies.get(source.ToBankAccount.AccountID),
        ),
      }
    : {};

/** The transfer, or nothing when a currency or the amount that came in is not known. */
export function transferFrom(
  source: TransferSource,
  currencies: Currencies,
  receipts: Receipts,
): Mapped<Transfer> {
  if (source.Status === 'DELETED') {
    return LEFT_OUT;
  }
  const { AccountID: fromAccountId } = source.FromBankAccount;
  return Transfer.safeParse({
    id: source.BankTransferID,
    ...timesOf(source),
    fromAccountId,
    toAccountId: source.ToBankAccount.AccountID,
    status: source.Status === 'AUTHORISED' ? 'posted' : undefined,
    date: dateOf(source.Date),
    ...moneyOf(source.Amount, currencies.get(fromAccountId)),
    ...receivedOf(source, currencies, receipts),
    ...present({ reference: source.Reference }),
  }).data;
}

/** The elements of a new transfer, or a refusal of an unknown currency. */
export function transferBody(input: TransferCreate): Result<Body> {
  const amount = fromMinorUnits(input.amount, input.currency);
  return amount.ok
    ? ok(
        given({
          FromBankAccount: { AccountID: input.fromAccountId },
          ToBankAccount: { AccountID: input.toAccountId },
          Amount: Number(amount.value),
          Date: input.date,
          Reference: input.reference,
        }),
      )
    : amount;
}
