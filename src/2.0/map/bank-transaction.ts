// Reads a bank transaction from Xero as the documents are read, with its account and direction.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/banktransactions
// - https://developer.xero.com/documentation/api/accounting/types (bank transaction types)
// Its tax, its lines and its totals have the same elements as those of an invoice.

import type { BankDirection } from '@billfold/server';
import { z } from 'zod';
import { Common } from './document';
import type { Source } from './document';

export const TYPES: Readonly<Record<BankDirection, string>> = {
  received: 'RECEIVE',
  spent: 'SPEND',
};

/** Stands for both types of a bank transaction. Xero's other types are left out by it. */
export const BANKED = 'BANKTRANSACTION';

const DIRECTIONS: Readonly<Record<string, BankDirection>> = {
  RECEIVE: 'received',
  SPEND: 'spent',
};

export const BankTransaction = z
  .object({
    ...Common,
    BankTransactionID: z.string(),
    BankAccount: z.object({ AccountID: z.string() }),
  })
  .transform(({ BankTransactionID, BankAccount, Type, ...rest }): Source => {
    const direction = DIRECTIONS[Type];
    const accountId = BankAccount.AccountID;
    return {
      ...rest,
      id: BankTransactionID,
      ...(direction === undefined
        ? { Type }
        : { Type: BANKED, banked: { accountId, direction } }),
    };
  });
