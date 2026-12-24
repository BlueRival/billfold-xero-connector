// Reads the chart of accounts.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/accounts
// - https://developer.xero.com/documentation/api/accounting/types (account types, bank account
//   types and system accounts)
// The type map was decided on billfold#8. A tax rate's id is its TaxType, so an account's TaxType
// is its taxRateId. CurrencyCode is given for bank accounts only.

import { Account as UnifiedAccount } from '@billfold/server';
import type { AccountType } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, present, statusOf, timesOf } from './map/common';
import type { Mapped } from './map/common';
import { listOf, readById } from './reads';
import type { Listed } from './reads';

const Account = z.object({
  AccountID: z.string(),
  Code: z.string().nullish(),
  Name: z.string(),
  Type: z.string(),
  Status: z.string(),
  Description: z.string().nullish(),
  BankAccountType: z.string().nullish(),
  CurrencyCode: z.string().nullish(),
  TaxType: z.string().nullish(),
  SystemAccount: z.string().nullish(),
  CreatedDateUTC: z.string().optional(),
  UpdatedDateUTC: z.string().optional(),
});
type Account = z.infer<typeof Account>;

const TYPES: Readonly<Record<string, AccountType>> = {
  BANK: 'bank',
  CURRENT: 'current_asset',
  CURRLIAB: 'current_liability',
  DEPRECIATN: 'expense',
  DIRECTCOSTS: 'cost_of_sales',
  EQUITY: 'equity',
  EXPENSE: 'expense',
  FIXED: 'fixed_asset',
  INVENTORY: 'inventory',
  LIABILITY: 'current_liability',
  NONCURRENT: 'non_current_asset',
  OTHERINCOME: 'other_income',
  OVERHEADS: 'expense',
  PREPAYMENT: 'current_asset',
  REVENUE: 'income',
  SALES: 'income',
  TERMLIAB: 'non_current_liability',
};

// The system accounts and bank account type that name a narrower unified type.
const NARROWER: Readonly<Record<string, AccountType>> = {
  'BANK/CREDITCARD': 'credit_card',
  'CURRENT/DEBTORS': 'accounts_receivable',
  'CURRLIAB/CREDITORS': 'accounts_payable',
};

function typeOf({
  Type,
  BankAccountType,
  SystemAccount,
}: Account): AccountType | undefined {
  const detail = Type === 'BANK' ? BankAccountType : SystemAccount;
  return NARROWER[`${Type}/${detail ?? ''}`] ?? TYPES[Type];
}

/** The unified account, left out when its type or status has no unified equivalent. */
export function accountFrom(account: Account): Mapped<UnifiedAccount> {
  const type = typeOf(account);
  const status = statusOf(account.Status);
  if (type === undefined || status === undefined) {
    return LEFT_OUT;
  }
  return UnifiedAccount.safeParse(
    present({
      id: account.AccountID,
      ...timesOf(account),
      status,
      code: account.Code,
      name: account.Name,
      description: account.Description,
      type,
      currency: account.CurrencyCode,
      taxRateId: account.TaxType,
    }),
  ).data;
}

const Accounts: z.ZodType<Listed<UnifiedAccount>> = z
  .object({ Accounts: z.array(Account) })
  .transform(({ Accounts: found }) => ({ records: found.map(accountFrom) }));

export const accounts: HandlerOf<'account'> = {
  list: listOf({
    path: 'Accounts',
    operation: 'account.list',
    schema: Accounts,
    paged: false,
    archived: false,
    changes: true,
  }),
  get: async (ctx, id) =>
    await readById(ctx, ['Accounts', id], {
      operation: 'account.get',
      schema: Accounts,
    }),
};
