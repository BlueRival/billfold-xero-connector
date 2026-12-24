import { RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  billPayments,
  payments,
} from '../../../../connectors/xero/src/2.0/payment';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the Payments answers of a demo company call, 2026-12-20, with invented values.
const ID = 'f1000000-0000-4000-8000-000000000001';
const INVOICE = 'd1000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const BANK = 'a1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const payment = (fields: Fields = {}) => ({
  PaymentID: ID,
  Date: MIDNIGHT,
  BankAmount: 132,
  Amount: 132,
  Reference: 'Transfer 7',
  CurrencyRate: 1,
  PaymentType: 'ACCRECPAYMENT',
  Status: 'AUTHORISED',
  UpdatedDateUTC: MIDNIGHT,
  IsReconciled: true,
  Account: { AccountID: BANK, Code: '090' },
  Invoice: {
    Type: 'ACCREC',
    InvoiceID: INVOICE,
    InvoiceNumber: 'INV-0001',
    CurrencyCode: 'USD',
    Contact: { ContactID: CONTACT, Name: 'Example Customer' },
  },
  ...fields,
});

const page = (records: readonly JsonValue[], pageCount = 1) => ({
  Payments: [...records],
  pagination: { page: 1, pageSize: 100, pageCount },
});

const listPayments = async (replies: readonly JsonValue[]) => {
  const { http, sent } = mockHttp(replies.map(body => reply(body)));
  if (payments.list === undefined) {
    throw new Error('The adapter has no list of payments.');
  }
  const found = await payments.list(callContext(http), {});
  return { found, sent, items: found.ok ? found.value.items : [] };
};

describe('the payments of a Xero organisation', () => {
  it('lists payments of invoices by their type and maps every field', async () => {
    const { items, sent } = await listPayments([page([payment()])]);
    expect(sent[0]?.url).toBe('https://api.xero.com/api.xro/2.0/Payments');
    expect(sent[0]?.query).toEqual({
      where: 'PaymentType=="ACCRECPAYMENT"',
      page: '1',
      pageSize: '100',
    });
    expect(items).toEqual([
      {
        id: ID,
        updatedAt: '2026-01-01T00:00:00.000Z',
        status: 'posted',
        contactId: CONTACT,
        date: '2026-01-01',
        currency: 'USD',
        exchangeRate: '1',
        amount: 13_200,
        accountId: BANK,
        reference: 'Transfer 7',
        unallocated: 0,
        allocations: [
          { documentType: 'invoice', documentId: INVOICE, amount: 13_200 },
        ],
      },
    ]);
  });

  it('marks a deleted payment void and inverts the rate of another currency', async () => {
    const { items } = await listPayments([
      page([payment({ Status: 'DELETED', CurrencyRate: 0.8 })]),
    ]);
    expect(items[0]).toMatchObject({ status: 'void', exchangeRate: '1.25' });
  });

  it('leaves out a payment of another type, such as a refund of a credit', async () => {
    const { items } = await listPayments([
      page([payment({ PaymentType: 'ARCREDITPAYMENT' })]),
    ]);
    expect(items).toEqual([]);
  });

  it('refuses a payment with no invoice, an unknown status or an amount that is not exact', async () => {
    const bare = Object.fromEntries(
      Object.entries(payment()).filter(([name]) => name !== 'Invoice'),
    );
    for (const record of [
      bare,
      payment({ Status: 'PENDING' }),
      payment({ Amount: 132.005 }),
    ]) {
      const { found } = await listPayments([page([record])]);
      expect(!found.ok && found.error.code).toBe('response_invalid');
    }
  });

  it('reads a payment with no account and no reference', async () => {
    const plain = Object.fromEntries(
      Object.entries(payment({ Reference: '' })).filter(
        ([name]) => name !== 'Account',
      ),
    );
    const { items } = await listPayments([page([plain])]);
    expect(items[0]).not.toHaveProperty('accountId');
    expect(items[0]).not.toHaveProperty('reference');
  });

  it('gives a cursor to the next page', async () => {
    const { found } = await listPayments([page([payment()], 2)]);
    expect(found.ok && found.value.nextCursor).toEqual(expect.any(String));
  });
});

describe('one payment of a Xero organisation', () => {
  const bill = payment({
    PaymentType: 'ACCPAYPAYMENT',
    Invoice: {
      Type: 'ACCPAY',
      InvoiceID: INVOICE,
      CurrencyCode: 'USD',
      Contact: { ContactID: CONTACT },
    },
  });

  it('reads a bill payment by its id', async () => {
    const { http, sent } = mockHttp([reply({ Payments: [bill] })]);
    const found = await billPayments.get?.(
      callContext(http),
      RemoteId.parse(ID),
    );
    expect(sent[0]?.url).toBe(
      `https://api.xero.com/api.xro/2.0/Payments/${ID}`,
    );
    expect(found?.ok === true && found.value.allocations).toEqual([
      { documentType: 'bill', documentId: INVOICE, amount: 13_200 },
    ]);
  });

  it('does not find a bill payment as a payment, nor an id that is not a Xero id', async () => {
    const { http, sent } = mockHttp([reply({ Payments: [bill] })]);
    const ctx = callContext(http);
    const other = await payments.get?.(ctx, RemoteId.parse(ID));
    const unknown = await payments.get?.(ctx, RemoteId.parse('INV-0001'));
    expect(
      [other, unknown].map(read => read?.ok === false && read.error.code),
    ).toEqual(['not_found', 'not_found']);
    expect(sent).toHaveLength(1);
  });

  it('lists bill payments by their type', async () => {
    const { http, sent } = mockHttp([reply(page([bill]))]);
    const found = await billPayments.list?.(callContext(http), {});
    expect(sent[0]?.query?.['where']).toBe('PaymentType=="ACCPAYPAYMENT"');
    expect(found?.ok === true && found.value.items).toHaveLength(1);
  });
});
