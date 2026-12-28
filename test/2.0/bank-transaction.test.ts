import {
  BankTransactionCreate,
  BankTransactionUpdate,
  RemoteId,
} from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { bankTransactions } from '../../src/2.0/bank-transaction';
import { callContext, mockHttp, reply } from '../mock';

// Bodies and answers shaped as demo company calls of 2026-12-28, with invented values.
const ID = 'd7000000-0000-4000-8000-000000000001';
const BANK = 'a1000000-0000-4000-8000-000000000009';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Element = Readonly<Record<string, string>>;
const answer = (element: Element) => ({
  BankTransactions: [
    {
      Type: 'SPEND',
      BankTransactionID: ID,
      BankAccount: { AccountID: BANK },
      Contact: { ContactID: CONTACT },
      Date: MIDNIGHT,
      Status: 'AUTHORISED',
      LineAmountTypes: 'NoTax',
      LineItems: [],
      SubTotal: 5,
      TotalTax: 0,
      Total: 5,
      CurrencyCode: 'USD',
      UpdatedDateUTC: MIDNIGHT,
      ...element,
    },
  ],
});
const account = (type: string, currency?: string) => ({
  Accounts: [
    {
      Type: type,
      ...(currency === undefined ? {} : { CurrencyCode: currency }),
    },
  ],
});
const NONE = reply({ Contacts: [{}] });

const INPUT = BankTransactionCreate.parse({
  direction: 'received',
  accountId: BANK,
  contactId: CONTACT,
  date: '2026-01-01',
  currency: 'USD',
  taxMode: 'none',
  lines: [{ amount: 500, tracking: [] }],
});

const create = async (...answers: readonly ReturnType<typeof reply>[]) => {
  const { http, sent } = mockHttp(answers);
  const made = await bankTransactions.create?.(callContext(http), INPUT, {});
  return { made, writes: sent.filter(({ method }) => method !== 'GET') };
};

const read = async (element: Element) => {
  const { http } = mockHttp([reply(answer(element))]);
  const found = await bankTransactions.get?.(
    callContext(http),
    RemoteId.parse(ID),
  );
  return found?.ok === true ? found.value : found?.error.code;
};

describe('the bank transactions of a Xero organisation', () => {
  it.each([
    [{}, { direction: 'spent', status: 'posted', accountId: BANK }],
    [{ Type: 'RECEIVE' }, { direction: 'received' }],
    [{ Status: 'VOIDED' }, { status: 'void' }],
  ])('reads %j as %j', async (element, unified) => {
    expect(await read(element)).toMatchObject(unified);
  });

  it.each([
    { Status: 'DELETED' },
    { Type: 'SPEND-OVERPAYMENT' },
    { Type: 'RECEIVE-TRANSFER' },
  ])('reads %j as not there', async element => {
    expect(await read(element)).toBe('not_found');
  });

  it.each([
    [account('CURRENT'), 'accountId'],
    [account('BANK', 'EUR'), 'currency'],
  ])('sends nothing when the account is %j', async (bank, path) => {
    const { made, writes } = await create(reply(bank));
    expect(made).toMatchObject({
      ok: false,
      error: { code: 'rejected', issues: [{ path }] },
    });
    expect(writes).toEqual([]);
  });

  it('sends nothing when the account is not there', async () => {
    const { made, writes } = await create(reply({}, 404));
    expect(made).toMatchObject({ error: { issues: [{ path: 'accountId' }] } });
    expect(writes).toEqual([]);
  });

  it('takes an account that does not say its currency', async () => {
    const { made, writes } = await create(
      reply(account('BANK')),
      NONE,
      reply(answer({ Type: 'RECEIVE' })),
    );
    expect(made?.ok).toBe(true);
    expect(writes).toHaveLength(1);
  });

  it('refuses a change to an account in another currency', async () => {
    const { http, sent } = mockHttp([
      reply(answer({})),
      reply(account('BANK', 'EUR')),
    ]);
    const changed = await bankTransactions.update?.(
      callContext(http),
      RemoteId.parse(ID),
      BankTransactionUpdate.parse({ accountId: BANK }),
      {},
    );
    expect(changed).toMatchObject({ error: { code: 'rejected' } });
    expect(sent.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('cannot be voided, since Xero only deletes them', () => {
    expect(Object.keys(bankTransactions)).not.toContain('void');
  });
});
