import { RefundCreate, RemoteId, VendorRefundCreate } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { refunds, vendorRefunds } from '../../src/2.0/refund';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the answers of the UK demo company, 2026-12-27, with invented values.
const ID = 'f1000000-0000-4000-8000-000000000009';
const CREDIT = 'd1000000-0000-4000-8000-000000000009';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const BANK = 'a1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const PARTY = { CurrencyCode: 'USD', Contact: { ContactID: CONTACT } };

/** A refund as a read gives it: what is paid back is named as an invoice. */
const refund = (fields: Fields = {}) => ({
  Payments: [
    {
      PaymentID: ID,
      Date: MIDNIGHT,
      Amount: 12.5,
      CurrencyRate: 1,
      PaymentType: 'ARCREDITPAYMENT',
      Status: 'AUTHORISED',
      UpdatedDateUTC: MIDNIGHT,
      Account: { AccountID: BANK },
      Invoice: { Type: 'ACCRECCREDIT', InvoiceID: CREDIT, ...PARTY },
      ...fields,
    },
  ],
});

const used = (kind: string, documentId: string) => ({
  contactId: CONTACT,
  date: '2026-01-02',
  currency: 'USD',
  amount: 1250,
  accountId: BANK,
  allocations: [{ documentType: kind, documentId, amount: 1250 }],
});
const ofCredit = RefundCreate.parse(used('credit_note', CREDIT));

const left = (Type: string, RemainingCredit = 20): Fields => ({
  Type,
  RemainingCredit,
  ...PARTY,
});

const run = async (
  input: RefundCreate,
  replies: Parameters<typeof mockHttp>[0],
) => {
  const { http, sent } = mockHttp(replies);
  const result = await refunds.create?.(callContext(http), input, {});
  return { result, sent };
};

describe('a refund that is read', () => {
  it.each([
    ['ARCREDITPAYMENT', 'ACCRECCREDIT', 'credit_note', CREDIT],
    [
      'AROVERPAYMENTPAYMENT',
      'AROVERPAYMENT',
      'payment',
      `overpayment:${CREDIT}`,
    ],
    ['ARPREPAYMENTPAYMENT', 'ARPREPAYMENT', 'payment', `prepayment:${CREDIT}`],
  ])('%s names what it pays back', async (type, Type, kind, documentId) => {
    const answer = refund({
      PaymentType: type,
      Invoice: { Type, InvoiceID: CREDIT, ...PARTY },
    });
    const { http } = mockHttp([reply(answer)]);
    const read = await refunds.get?.(callContext(http), RemoteId.parse(ID));
    expect(read).toEqual({
      ok: true,
      value: {
        id: ID,
        updatedAt: '2026-01-01T00:00:00.000Z',
        status: 'posted',
        contactId: CONTACT,
        date: '2026-01-01',
        currency: 'USD',
        exchangeRate: '1',
        amount: 1250,
        accountId: BANK,
        allocations: [{ documentType: kind, documentId, amount: 1250 }],
        unallocated: 0,
      },
    });
  });

  it('is not found on the other side, nor is a payment of an invoice', async () => {
    const { http } = mockHttp([
      reply(refund()),
      reply(refund({ PaymentType: 'ACCRECPAYMENT' })),
    ]);
    const ctx = callContext(http);
    const id = RemoteId.parse(ID);
    expect([
      await vendorRefunds.get?.(ctx, id),
      await refunds.get?.(ctx, id),
    ]).toMatchObject([
      { error: { code: 'not_found' } },
      { error: { code: 'not_found' } },
    ]);
  });

  it('is not understood when it does not say what it pays back', async () => {
    const { Invoice: _left, ...rest } = refund().Payments[0] ?? {};
    const { http } = mockHttp([reply({ Payments: [rest] })]);
    const read = await refunds.get?.(callContext(http), RemoteId.parse(ID));
    expect(read).toMatchObject({ error: { code: 'response_invalid' } });
  });

  it('is listed with a filter for the three types of its side', async () => {
    const { http, sent } = mockHttp([reply(refund())]);
    const page = await vendorRefunds.list?.(callContext(http), {});
    expect(page).toEqual({ ok: true, value: { items: [] } });
    expect(sent[0]?.query).toMatchObject({
      where:
        'PaymentType=="APCREDITPAYMENT" OR PaymentType=="APOVERPAYMENTPAYMENT" OR PaymentType=="APPREPAYMENTPAYMENT"',
    });
  });
});

describe('a new refund', () => {
  it.each([
    ['credit_note', CREDIT, 'CreditNotes', 'CreditNote', 'CreditNoteID'],
    [
      'payment',
      `overpayment:${CREDIT}`,
      'Overpayments',
      'Overpayment',
      'OverpaymentID',
    ],
    [
      'payment',
      `prepayment:${CREDIT}`,
      'Prepayments',
      'Prepayment',
      'PrepaymentID',
    ],
  ])(
    'of a %s %s reads it, then puts the payment',
    async (kind, documentId, path, element, key) => {
      const types = {
        CreditNote: ['ACCRECCREDIT', 'ARCREDITPAYMENT'],
        Overpayment: ['RECEIVE-OVERPAYMENT', 'AROVERPAYMENTPAYMENT'],
        Prepayment: ['RECEIVE-PREPAYMENT', 'ARPREPAYMENTPAYMENT'],
      };
      const [Type = '', PaymentType = ''] =
        Object.entries(types).find(([name]) => name === element)?.[1] ?? [];
      const { Invoice: _named, ...answer } = refund().Payments[0] ?? {};
      const { result, sent } = await run(
        RefundCreate.parse(used(kind, documentId)),
        [
          reply({ [path]: [left(Type)] }),
          // The answer to a create names it as what it is.
          reply({
            Payments: [
              {
                ...answer,
                PaymentType,
                [element]: { [key]: CREDIT, ...PARTY },
              },
            ],
          }),
        ],
      );
      expect(result).toMatchObject({
        ok: true,
        value: { allocations: [{ documentType: kind, documentId }] },
      });
      expect(sent[0]?.url.endsWith(`/${path}/${CREDIT}`)).toBe(true);
      expect(sent[1]?.body).toEqual({
        kind: 'json',
        value: {
          Payments: [
            {
              [element]: { [key]: CREDIT },
              Account: { AccountID: BANK },
              Date: '2026-01-02',
              Amount: 12.5,
            },
          ],
        },
      });
    },
  );

  it.each([
    [
      'more than is left',
      left('ACCRECCREDIT', 12.49),
      'over_allocated',
      'allocations.0.amount',
    ],
    [
      'a credit of a vendor',
      left('ACCPAYCREDIT'),
      'other',
      'allocations.0.documentId',
    ],
    [
      'another contact',
      { ...left('ACCRECCREDIT'), Contact: { ContactID: BANK } },
      'other',
      'contactId',
    ],
    [
      'another currency',
      { ...left('ACCRECCREDIT'), CurrencyCode: 'EUR' },
      'other',
      'currency',
    ],
  ])('refuses %s before it writes', async (_what, credit, reason, path) => {
    const { result, sent } = await run(ofCredit, [
      reply({ CreditNotes: [credit] }),
    ]);
    expect(result).toMatchObject({
      error: { code: 'rejected', reason, issues: [{ path }] },
    });
    expect(sent).toHaveLength(1);
  });

  it('refuses a payment of an invoice, which has nothing to pay back', async () => {
    const input = RefundCreate.parse(used('payment', CREDIT));
    const { result, sent } = await run(input, []);
    expect(result).toMatchObject({
      error: {
        code: 'rejected',
        issues: [{ path: 'allocations.0.documentId' }],
      },
    });
    expect(sent).toHaveLength(0);
  });

  it('says so when the credit is not there, and passes on any other failure', async () => {
    const missing = await run(ofCredit, [reply({}, 404)]);
    const failed = await run(ofCredit, [reply({}, 503)]);
    expect([missing.result, failed.result]).toMatchObject([
      {
        error: {
          code: 'rejected',
          issues: [{ path: 'allocations.0.documentId' }],
        },
      },
      { error: { code: 'unavailable' } },
    ]);
  });

  it('refuses an amount in a currency it cannot place, and a refund of nothing', async () => {
    const odd = RefundCreate.parse({
      ...used('credit_note', CREDIT),
      currency: 'XXX',
    });
    const { result, sent } = await run(odd, []);
    const nothing = await run({ ...ofCredit, allocations: [] }, []);
    expect(result?.ok).toBe(false);
    expect(nothing.result).toMatchObject({ error: { code: 'internal' } });
    expect([...sent, ...nothing.sent]).toEqual([]);
  });

  it('gives the first one again when it is sent again with its key', async () => {
    const usedBefore = {
      Detail: 'Idempotency Key: key-1 is used with a different request.',
    };
    const { http, sent } = mockHttp([
      reply({ CreditNotes: [left('ACCRECCREDIT', 0)] }),
      reply(usedBefore, 400),
      reply(refund()),
    ]);
    const key = 'key-1';
    const result = await refunds.create?.(callContext(http), ofCredit, { key });
    expect(result).toMatchObject({ ok: true, value: { id: ID } });
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'PUT', 'PUT']);
  });

  it('from a vendor pays back a vendor credit', async () => {
    const answer = refund({
      PaymentType: 'APCREDITPAYMENT',
      Invoice: { Type: 'ACCPAYCREDIT', InvoiceID: CREDIT, ...PARTY },
    });
    const { http } = mockHttp([
      reply({ CreditNotes: [left('ACCPAYCREDIT')] }),
      reply(answer),
    ]);
    const input = VendorRefundCreate.parse(used('vendor_credit', CREDIT));
    const result = await vendorRefunds.create?.(callContext(http), input, {});
    expect(result).toMatchObject({
      ok: true,
      value: { allocations: [{ documentType: 'vendor_credit' }] },
    });
  });
});

describe('the void of a refund', () => {
  it('deletes it, after reading it', async () => {
    const { http, sent } = mockHttp([
      reply(refund()),
      reply(refund({ Status: 'DELETED' })),
    ]);
    const id = RemoteId.parse(ID);
    const result = await refunds.void?.(callContext(http), id, {});
    expect(result).toMatchObject({ ok: true, value: { status: 'void' } });
    expect(sent[1]).toMatchObject({
      method: 'POST',
      body: { kind: 'json', value: { Status: 'DELETED' } },
    });
  });

  it('does not touch a payment of an invoice', async () => {
    const { http, sent } = mockHttp([
      reply(refund({ PaymentType: 'ACCRECPAYMENT' })),
    ]);
    const id = RemoteId.parse(ID);
    const result = await refunds.void?.(callContext(http), id, {});
    expect(result).toMatchObject({ error: { code: 'not_found' } });
    expect(sent).toHaveLength(1);
  });
});
