// Reads, creates and changes the chart of accounts.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/accounts
// - https://developer.xero.com/documentation/api/accounting/types (account types, bank account
//   types and system accounts)
// The type map was decided on billfold#8. A tax rate's id is its TaxType, so an account's TaxType
// is its taxRateId. CurrencyCode is given for bank accounts only.
// Demo company, 2026-12-26:
// - "Cannot update account details and STATUS on the same request", and "Can only update STATUS on
//   Archived accounts".
// - A tax type that does not fit the type of the account is refused, and one that does not exist
//   too, without naming the field, so it is read first.
// - A new account with no tax type gets one from Xero. A CurrencyCode is dropped with no error from
//   an account that is not a bank account. A code cannot be removed; a description can.
// - An id that no account has is refused as "Account is not found", so the account is read first.

import { Account as UnifiedAccount } from '@billfold/server';
import type { AccountType, AccountUpdate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { accountBody } from './map/account-body';
import type { Body } from './map/body';
import { LEFT_OUT, present, statusOf, timesOf } from './map/common';
import type { Mapped } from './map/common';
import { listOf, readById } from './reads';
import type { Listed } from './reads';
import { checkTaxRates } from './references';
import { send } from './writes';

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

const readAccount = async (ctx: CallContext, id: string) =>
  await readById(ctx, ['Accounts', id], {
    operation: 'account.get',
    schema: Accounts,
  });

/** The fields to send. Several Xero types are one unified type, so a type that stays is left out. */
function fieldsOf(current: UnifiedAccount, changes: AccountUpdate): Body {
  const { type, ...others } = changes;
  return accountBody(type === current.type ? others : changes);
}

/**
 * The bodies of a change, in the order they are sent. The status goes on its own: an archived
 * account is brought back before anything else of it is changed, and archived after.
 */
function stepsOf(
  current: UnifiedAccount,
  changes: AccountUpdate,
): readonly Body[] {
  const { status = current.status } = changes;
  const fields = fieldsOf(current, changes);
  const moves =
    status === current.status ? [] : [{ Status: status.toUpperCase() }];
  const writes = Object.keys(fields).length > 0 ? [fields] : [];
  return status === 'active' ? [...moves, ...writes] : [...writes, ...moves];
}

/** Sends each step, and answers the account as the last one left it. */
async function change(
  ctx: CallContext,
  current: UnifiedAccount,
  changes: AccountUpdate,
): Promise<Result<UnifiedAccount>> {
  let account: Result<UnifiedAccount> = ok(current);
  for (const body of stepsOf(current, changes)) {
    const path = `Accounts/${current.id}`;
    const operation = 'account.update';
    const write = { method: 'POST', path, operation, body } as const;
    account = await send(ctx, write, Accounts);
    if (!account.ok) {
      return account;
    }
  }
  return account;
}

export const accounts: HandlerOf<'account'> = {
  list: listOf({
    path: 'Accounts',
    operation: 'account.list',
    schema: Accounts,
    paged: false,
    archived: false,
    changes: true,
  }),
  get: readAccount,
  create: async (ctx, input, options) => {
    const { taxRateId } = input;
    const checked = await checkTaxRates(ctx, { taxRateId });
    const create = {
      method: 'PUT',
      path: 'Accounts',
      operation: 'account.create',
      body: accountBody(input),
      ...options,
    } as const;
    return checked.ok ? await send(ctx, create, Accounts) : checked;
  },
  update: async (ctx, id, changes) => {
    const current = await readAccount(ctx, id);
    if (!current.ok) {
      return current;
    }
    const { taxRateId } = changes;
    const checked = await checkTaxRates(ctx, { taxRateId });
    return checked.ok ? await change(ctx, current.value, changes) : checked;
  },
};
