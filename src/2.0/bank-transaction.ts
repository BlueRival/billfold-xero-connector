// Reads, creates, changes and deletes money that was received or spent with no invoice or bill.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/banktransactions
// - https://developer.xero.com/documentation/api/accounting/types (bank transaction types)
// - https://developer.xero.com/documentation/api/accounting/accounts (Type BANK, CurrencyCode)
// Demo company, 2026-12-28:
// - The type is SPEND or RECEIVE. The same endpoint holds overpayments and prepayments, which are
//   read as payments (advances.ts), and the two sides of a transfer; the filter leaves them out.
// - An element left out of a change keeps its value, and the type can change.
// - One that is reconciled takes no change and no delete. There is no void ("not of valid status
//   for modification") and no draft.
// - The currency is that of the bank account: another one that is sent is dropped with no error, so
//   it is checked here. A change to an account in another currency would keep the numbers and
//   change the currency, so it is refused.
// - A contact is needed, and a total above zero. A line takes a discount only when the total still
//   fits its amounts, so none is written.
// - A Reference of 256 characters or more is answered with a fault that does not say why.

import { BankTransaction as Unified } from '@billfold/server';
import type {
  BankTransactionCreate,
  BankTransactionUpdate,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { deletedOf } from './deleted';
import { QUERY, bodyOf, changed, deleted, mappedFrom, sent } from './document';
import type { DocumentKind } from './document';
import { BANKED, BankTransaction, TYPES } from './map/bank-transaction';
import { given } from './map/body';
import type { Body } from './map/body';
import type { Source } from './map/document';
import type { DocumentFields } from './map/document-body';
import { Pagination, readById } from './reads';
import type { Listed } from './reads';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';

const Answer: z.ZodType<Sources<Source>> = z
  .object({
    BankTransactions: z.array(BankTransaction),
    pagination: Pagination,
  })
  .transform(({ BankTransactions: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

const KIND: DocumentKind<Unified> = {
  object: 'bank_transaction',
  path: 'BankTransactions',
  type: BANKED,
  answer: Answer,
  schema: Unified,
  statuses: { AUTHORISED: 'posted', VOIDED: 'void' },
};

const OF_KIND = '(Type=="SPEND" OR Type=="RECEIVE")';

const readers = readersOf({
  object: KIND.object,
  path: KIND.path,
  query: QUERY,
  listQuery: { where: OF_KIND },
  answer: KIND.answer,
  mapAll: async (ctx, sources) => await mappedFrom(ctx, KIND, sources),
});
const STORED = { kind: KIND, get: readers.get };

/** An account, as far as it says whether money can come into it, and in which currency. */
interface Account {
  readonly isBank: boolean;
  readonly currency: string | undefined;
}

const Accounts: z.ZodType<Listed<Account>> = z
  .object({
    Accounts: z.array(
      z.object({ Type: z.string(), CurrencyCode: z.string().optional() }),
    ),
  })
  .transform(({ Accounts: accounts }) => ({
    records: accounts.map(({ Type, CurrencyCode }) => ({
      isBank: Type === 'BANK',
      currency: CurrencyCode,
    })),
  }));

const refused = (path: string, message: string) =>
  err(
    createError('rejected', { reason: 'other', issues: [{ path, message }] }),
  );

/** Refuses an account that is not a bank account, or is in another currency. */
async function checkAccount(
  ctx: CallContext,
  id: string | undefined,
  currency: string,
): Promise<Result<void>> {
  if (id === undefined) {
    return ok(undefined);
  }
  const found = await readById(ctx, ['Accounts', id], {
    operation: 'account.get',
    schema: Accounts,
  });
  if (!found.ok) {
    return found.error.code === 'not_found'
      ? refused('accountId', 'No account has this id.')
      : found;
  }
  if (!found.value.isBank) {
    return refused('accountId', 'This is not a bank account.');
  }
  return (found.value.currency ?? currency) === currency
    ? ok(undefined)
    : refused('currency', 'The bank account is in another currency.');
}

/** The elements that only a bank transaction has, with the others that the fields give. */
async function bodyFor(
  ctx: CallContext,
  fields: BankTransactionUpdate,
  { currency, taxMode }: Pick<Unified, 'currency' | 'taxMode'>,
): Promise<Result<Body>> {
  const { accountId, direction, date, ...rest } = fields;
  const checked = await checkAccount(ctx, accountId, currency);
  if (!checked.ok) {
    return checked;
  }
  const shared: DocumentFields = {
    ...rest,
    ...(date === undefined ? {} : { issueDate: date }),
  };
  const body = await bodyOf(ctx, KIND, [shared, currency, taxMode]);
  return body.ok
    ? ok({
        ...given({
          Type: direction === undefined ? undefined : TYPES[direction],
          BankAccount:
            accountId === undefined ? undefined : { AccountID: accountId },
        }),
        ...body.value,
      })
    : body;
}

type Handler = ObjectHandler<
  Unified,
  BankTransactionCreate,
  BankTransactionUpdate
>;

const create: Handler['create'] = async (ctx, input, options) => {
  const body = await bodyFor(ctx, input, input);
  return body.ok
    ? await sent(ctx, KIND, { body: body.value, ...options })
    : body;
};

const update: Handler['update'] = async (ctx, id, changes) => {
  const make = async ({ currency, taxMode }: Unified) =>
    await bodyFor(ctx, changes, {
      currency,
      taxMode: changes.taxMode ?? taxMode,
    });
  return await changed(ctx, STORED, [id, make]);
};

export const bankTransactions: HandlerOf<'bank_transaction'> = {
  ...readers,
  create,
  update,
  delete: async (ctx, id) => await deleted(ctx, STORED, id),
  listDeleted: deletedOf({
    object: KIND.object,
    path: KIND.path,
    kind: OF_KIND,
  }),
};
