// Reads, creates and deletes transfers between two bank accounts.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/banktransfers
// - https://developer.xero.com/documentation/api/accounting/banktransactions (the two sides of a transfer)
// - https://developer.xero.com/documentation/api/accounting/accounts (Type BANK, CurrencyCode)
// Demo company, 2026-12-28:
// - One answer holds every transfer. If-Modified-Since finds the new ones, and with includeDeleted the deleted
//   ones too. A transfer says when it was made, and not when it was deleted.
// - A transfer cannot be changed ("Bank Transfers cannot be updated."). A POST with the status DELETED deletes it.
// - It names no currency, so the bank accounts are read. When the two differ, what came in is the total of the
//   bank transaction on that side. CurrencyRate is rounded, so it is not used for it.
// - One between two currencies cannot be created ("Multicurrency Bank Transfers ..."). A currency that is sent is
//   not looked at, so it is checked here.
// - A where clause of 25 ids is answered, and one of 30 is a 404, because the address is too long.

import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { DeletedRecord } from '@billfold/server';
import type {
  Transfer,
  TransferCreate,
  TransferUpdate,
} from '@billfold/server';
import { z } from 'zod';
import { currencyOf } from './currency';
import type { Body } from './map/body';
import { LEFT_OUT } from './map/common';
import type { Mapped } from './map/common';
import {
  TransferSource,
  isExchange,
  transferBody,
  transferFrom,
} from './map/transfer';
import type { Currencies, Receipts } from './map/transfer';
import { listRequest, readById, recordOf } from './reads';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';
import { readOf, writeOf } from './request';

const PATH = 'BankTransfers';

const Answer = z
  .object({ BankTransfers: z.array(TransferSource) })
  .transform(({ BankTransfers: sources }): Sources<TransferSource> => ({
    sources,
  }));

const Banks = z
  .object({
    Accounts: z.array(
      z.object({ AccountID: z.string(), CurrencyCode: z.string().optional() }),
    ),
  })
  .transform(({ Accounts: accounts }) => accounts);

/** The currency of every bank account, archived ones too. An account without one has the base currency. */
async function banksOf(ctx: CallContext): Promise<Result<Currencies>> {
  const operation = 'account.list';
  const query = { where: 'Type=="BANK"' };
  const request = readOf(ctx, { path: 'Accounts', operation, query });
  const found = await ctx.http.json(request, Banks);
  if (!found.ok) {
    return found;
  }
  const accounts = found.value.value;
  const isTold = accounts.every(({ CurrencyCode: code }) => code !== undefined);
  const base = isTold ? ok('') : await currencyOf(ctx, operation);
  return base.ok
    ? ok(
        new Map(
          accounts.map(({ AccountID: id, CurrencyCode: code }) => [
            id,
            code ?? base.value,
          ]),
        ),
      )
    : base;
}

const Totals = z
  .object({
    BankTransactions: z.array(
      z.object({ BankTransactionID: z.string(), Total: z.number() }),
    ),
  })
  .transform(({ BankTransactions: found }) =>
    found.map(({ BankTransactionID, Total }): [string, number] => [
      BankTransactionID,
      Total,
    ]),
  );

const IDS_PER_CALL = 20;

/** The totals of these bank transactions, by id. */
async function totalsOf(
  ctx: CallContext,
  ids: readonly string[],
): Promise<Result<Receipts>> {
  const totals = new Map<string, number>();
  for (let start = 0; start < ids.length; start += IDS_PER_CALL) {
    const some = ids.slice(start, start + IDS_PER_CALL);
    const where = some.map(id => `BankTransactionID==guid("${id}")`);
    const request = readOf(ctx, {
      path: 'BankTransactions',
      operation: 'bank_transaction.list',
      query: { where: where.join(' OR ') },
    });
    const found = await ctx.http.json(request, Totals);
    if (!found.ok) {
      return found;
    }
    for (const [id, total] of found.value.value) {
      totals.set(id, total);
    }
  }
  return ok(totals);
}

async function mapAll(
  ctx: CallContext,
  sources: readonly TransferSource[],
): Promise<Result<readonly Mapped<Transfer>[]>> {
  if (sources.length === 0) {
    return ok([]);
  }
  const banks = await banksOf(ctx);
  if (!banks.ok) {
    return banks;
  }
  const currencies = banks.value;
  const receipts = await totalsOf(
    ctx,
    sources
      .filter(source => isExchange(source, currencies))
      .map(({ ToBankTransactionID: id }) => id),
  );
  return receipts.ok
    ? ok(sources.map(one => transferFrom(one, currencies, receipts.value)))
    : receipts;
}

const refused = (path: string, message: string): Result<never> =>
  err(
    createError('rejected', { reason: 'other', issues: [{ path, message }] }),
  );

/** The body of a new transfer, unless Xero would refuse it or save it in another currency. */
function bodyOf(input: TransferCreate, currencies: Currencies): Result<Body> {
  const { fromAccountId, toAccountId, currency } = input;
  const missing = Object.entries({ fromAccountId, toAccountId }).find(
    ([, id]) => !currencies.has(id),
  );
  if (missing !== undefined) {
    return refused(missing[0], 'No bank account has this id.');
  }
  if (currencies.get(fromAccountId) !== currency) {
    return refused('currency', 'The bank account is in another currency.');
  }
  return currencies.get(toAccountId) === currency
    ? transferBody(input)
    : refused('toAccountId', 'The bank account is in another currency.');
}

type Handler = ObjectHandler<Transfer, TransferCreate, TransferUpdate>;

const create: Handler['create'] = async (ctx, input, options) => {
  const banks = await banksOf(ctx);
  if (!banks.ok) {
    return banks;
  }
  const body = bodyOf(input, banks.value);
  if (!body.ok) {
    return body;
  }
  const request = writeOf(ctx, {
    method: 'PUT',
    path: PATH,
    operation: 'transfer.create',
    body: { [PATH]: [body.value] },
    ...options,
  });
  const made = await ctx.http.json(request, Answer);
  if (!made.ok) {
    return made;
  }
  const { sources } = made.value.value;
  const records = sources.map(one => transferFrom(one, banks.value, new Map()));
  return recordOf(ok({ records }));
};

const There = z
  .object({ BankTransfers: z.array(z.object({ Status: z.string() })) })
  .transform(({ BankTransfers: found }) => ({
    records: found.map(({ Status }) =>
      Status === 'DELETED' ? LEFT_OUT : Status,
    ),
  }));

const remove: Handler['delete'] = async (ctx, id) => {
  const operation = 'transfer.delete';
  const there = await readById(ctx, [PATH, id], { operation, schema: There });
  if (!there.ok) {
    return there;
  }
  const request = writeOf(ctx, {
    method: 'POST',
    path: `${PATH}/${id}`,
    operation,
    body: { Status: 'DELETED' },
  });
  const answer = await ctx.http.text(request);
  return answer.ok ? ok(undefined) : answer;
};

const Gone = Answer.transform(({ sources }) =>
  sources
    .filter(({ Status }) => Status === 'DELETED')
    .map(({ BankTransferID: id }) => ({ id })),
).pipe(z.array(DeletedRecord));

const listDeleted: Handler['listDeleted'] = async (ctx, { since }) => {
  const endpoint = {
    path: PATH,
    operation: 'transfer.list_deleted',
    paged: false,
    archived: false,
    changes: true,
    query: { includeDeleted: 'true' },
  };
  const request = listRequest(ctx, endpoint, [{ modifiedSince: since }, 1]);
  const found = await ctx.http.json(request, Gone);
  return found.ok ? ok({ items: found.value.value }) : found;
};

export const transfers: HandlerOf<'transfer'> = {
  ...readersOf({
    object: 'transfer',
    path: PATH,
    query: {},
    listQuery: {},
    answer: Answer,
    mapAll,
  }),
  create,
  delete: remove,
  listDeleted,
};
