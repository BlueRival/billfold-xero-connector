import { Instant, RemoteId, TransferCreate } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { transfers } from '../../src/2.0/transfer';
import { callContext, mockHttp, reply } from '../mock';

// Answers shaped as demo company calls of 2026-12-28, with invented values.
const ID = 'da000000-0000-4000-8000-000000000001';
const POUNDS = 'a1000000-0000-4000-8000-000000000009';
const SAVINGS = 'a1000000-0000-4000-8000-00000000000a';
const DOLLARS = 'a1000000-0000-4000-8000-00000000000b';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Side = Readonly<Record<'AccountID', string>>;
const side = (n: number): string =>
  `dc000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const transfer = (to = SAVINGS, n = 1, Status = 'AUTHORISED') => ({
  BankTransferID: ID,
  CreatedDateUTC: MIDNIGHT,
  Date: MIDNIGHT,
  FromBankAccount: { AccountID: POUNDS },
  ToBankAccount: { AccountID: to },
  ToBankTransactionID: side(n),
  Amount: 12.5,
  CurrencyRate: 1.2504,
  Status,
});
type Found = Readonly<Record<string, string | number | Side>>;
const answer = (...found: readonly Found[]) => reply({ BankTransfers: found });
const BANKS = reply({
  Accounts: [
    { AccountID: POUNDS, CurrencyCode: 'GBP' },
    { AccountID: SAVINGS, CurrencyCode: 'GBP' },
    { AccountID: DOLLARS, CurrencyCode: 'USD' },
  ],
});
const totals = (...numbers: readonly number[]) =>
  reply({
    BankTransactions: numbers.map(n => ({
      BankTransactionID: side(n),
      Total: 15.63,
    })),
  });
const DOWN = reply({}, 503);

type Replies = readonly ReturnType<typeof reply>[];
const get = async (...replies: Replies) => {
  const { http } = mockHttp(replies);
  return await transfers.get?.(callContext(http), RemoteId.parse(ID));
};
const list = async (...replies: Replies) => {
  const { http, sent } = mockHttp(replies);
  return { found: await transfers.list?.(callContext(http), {}), sent };
};
const create = async (change: object, ...replies: Replies) => {
  const { http, sent } = mockHttp(replies);
  const input = TransferCreate.parse({
    fromAccountId: POUNDS,
    toAccountId: SAVINGS,
    date: '2026-01-01',
    amount: 1250,
    currency: 'GBP',
    ...change,
  });
  const made = await transfers.create?.(callContext(http), input, {});
  return { made, writes: sent.filter(({ method }) => method !== 'GET') };
};
const remove = async (...replies: Replies) => {
  const { http, sent } = mockHttp(replies);
  const ctx = callContext(http);
  const done = await transfers.delete?.(ctx, RemoteId.parse(ID), {});
  return { done, writes: sent.filter(({ method }) => method !== 'GET') };
};

describe('the transfers of a Xero organisation', () => {
  it('have what came in from the bank transaction, not from the rounded rate', async () => {
    const found = await get(answer(transfer(DOLLARS)), BANKS, totals(1));
    expect(found).toMatchObject({
      value: {
        amount: 1250,
        currency: 'GBP',
        received: { amount: 1563, currency: 'USD' },
      },
    });
  });

  it('are not readable when what came in is not told', async () => {
    const found = await get(answer(transfer(DOLLARS)), BANKS, totals());
    expect(found).toMatchObject({ error: { code: 'response_invalid' } });
  });

  it('are in the base currency when the accounts name none', async () => {
    const found = await get(
      answer(transfer()),
      reply({ Accounts: [{ AccountID: POUNDS }, { AccountID: SAVINGS }] }),
      reply({ Organisations: [{ BaseCurrency: 'NZD' }] }),
    );
    expect(found).toMatchObject({ value: { currency: 'NZD' } });
    expect(found).not.toHaveProperty('value.received');
  });

  it('are not there once deleted', async () => {
    const found = await get(answer(transfer(SAVINGS, 1, 'DELETED')), BANKS);
    expect(found).toMatchObject({ error: { code: 'not_found' } });
  });

  it('are listed with at most 20 sides asked for in one call', async () => {
    const numbers = Array.from({ length: 21 }, (_, n) => n + 1);
    const { found, sent } = await list(
      answer(...numbers.map(n => transfer(DOLLARS, n))),
      BANKS,
      totals(...numbers.slice(0, 20)),
      totals(21),
    );
    expect(found?.ok === true && found.value.items).toHaveLength(21);
    expect(sent[3]?.query).toEqual({
      where: `BankTransactionID==guid("${side(21)}")`,
    });
  });

  it('need no other call when there are none', async () => {
    const { found, sent } = await list(answer());
    expect(found).toMatchObject({ value: { items: [] } });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['the transfers', [DOWN]],
    ['the accounts', [answer(transfer(DOLLARS)), DOWN]],
    ['what came in', [answer(transfer(DOLLARS)), BANKS, DOWN]],
  ])('pass on the failure to read %s', async (_what, replies) => {
    const { found } = await list(...replies);
    expect(found).toMatchObject({ error: { code: 'unavailable' } });
  });

  it('name the deleted ones, and not the new ones', async () => {
    const { http } = mockHttp([
      answer(transfer(), transfer(SAVINGS, 2, 'DELETED')),
    ]);
    const since = Instant.parse('2026-01-01T00:00:00.000Z');
    const gone = await transfers.listDeleted?.(callContext(http), { since });
    expect(gone).toEqual({ ok: true, value: { items: [{ id: ID }] } });
  });
});

describe('a new transfer in Xero', () => {
  it.each([
    [{ fromAccountId: ID }, 'fromAccountId'],
    [{ toAccountId: ID }, 'toAccountId'],
    [{ currency: 'USD' }, 'currency'],
    [{ toAccountId: DOLLARS }, 'toAccountId'],
  ])('is refused before it is sent for %j', async (change, path) => {
    const { made, writes } = await create(change, BANKS);
    expect(made).toMatchObject({
      error: { code: 'rejected', issues: [{ path }] },
    });
    expect(writes).toEqual([]);
  });

  it.each([
    ['the accounts', [DOWN]],
    ['the create', [BANKS, DOWN]],
  ])('passes on the failure of %s', async (_what, replies) => {
    const { made } = await create({}, ...replies);
    expect(made).toMatchObject({ error: { code: 'unavailable' } });
  });
});

describe('a transfer that is deleted in Xero', () => {
  it('is not deleted twice', async () => {
    const { done, writes } = await remove(
      answer(transfer(SAVINGS, 1, 'DELETED')),
    );
    expect(done).toMatchObject({ error: { code: 'not_found' } });
    expect(writes).toEqual([]);
  });

  it('passes on a refusal', async () => {
    const { done } = await remove(answer(transfer()), DOWN);
    expect(done).toMatchObject({ error: { code: 'unavailable' } });
  });
});
