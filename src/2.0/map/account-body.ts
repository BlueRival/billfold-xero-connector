// The unified fields of an account to the body of a write.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/accounts (PUT and POST Accounts)
// - https://developer.xero.com/documentation/api/accounting/types (account types)
// Several Xero types are one unified type; a new account gets the plainest of them. A bank account
// or a credit card needs its number, which the unified account does not have, and Xero makes the
// receivable and the payable account itself, so none of these is written.

import type { AccountType, AccountUpdate } from '@billfold/server';
import { given } from './body';
import type { Body } from './body';

/** The Xero type of each unified type that is written. */
const SENT_TYPES: Readonly<Partial<Record<AccountType, string>>> = {
  current_asset: 'CURRENT',
  inventory: 'INVENTORY',
  fixed_asset: 'FIXED',
  non_current_asset: 'NONCURRENT',
  current_liability: 'CURRLIAB',
  non_current_liability: 'TERMLIAB',
  equity: 'EQUITY',
  income: 'REVENUE',
  other_income: 'OTHERINCOME',
  cost_of_sales: 'DIRECTCOSTS',
  expense: 'EXPENSE',
};

/** The types a new account can have. */
export const ACCOUNT_TYPES: readonly string[] = Object.keys(SENT_TYPES);

/** The fields given, under their Xero names. The status is sent on its own. */
export const accountBody = ({
  code,
  name,
  description,
  type,
  taxRateId,
}: AccountUpdate): Body =>
  given({
    Code: code,
    Name: name,
    Description: description,
    Type: type === undefined ? undefined : SENT_TYPES[type],
    TaxType: taxRateId,
  });
