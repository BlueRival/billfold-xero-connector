import { BillPaymentCreate, PaymentCreate, RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { paymentBody } from '../../../../connectors/xero/src/2.0/map/payment-body';
import {
  billPayments,
  payments,
} from '../../../../connectors/xero/src/2.0/payment';
import { callContext, mockHttp, reply } from '../mock';

// Bodies and answers shaped as sandbox calls of 2026-12-20, with invented values.
const PAYMENT_ID = 'f1000000-0000-4000-8000-000000000001';
const DOCUMENT = 'd1000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const OTHER = 'c1000000-0000-4000-8000-000000000002';
const BANK = 'a1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const owing = (fields: Fields = {}) => ({
  Invoices: [
    {
      Type: 'ACCREC',
      Contact: { ContactID: CONTACT },
      CurrencyCode: 'USD',
      AmountDue: 20,
      ...fields,
    },
  ],
});

const answer = (status: string, fields: Fields = {}) => ({
  Payments: [
    {
      PaymentID: PAYMENT_ID,
      Date: MIDNIGHT,
      Amount: 12.5,
      CurrencyRate: 1,
      PaymentType: 'ACCRECPAYMENT',
      Status: status,
      UpdatedDateUTC: MIDNIGHT,
      Account: { AccountID: BANK },
      Invoice: {
        Type: 'ACCREC',
        InvoiceID: DOCUMENT,
        CurrencyCode: 'USD',
        Contact: { ContactID: CONTACT },
      },
      ...fields,
    },
  ],
});

const fields = {
  contactId: CONTACT,
  date: '2026-01-02',
  currency: 'USD',
  amount: 1250,
  accountId: BANK,
};
const PAYMENT = PaymentCreate.parse({
  ...fields,
  allocations: [
    { documentType: 'invoice', documentId: DOCUMENT, amount: 1250 },
  ],
});
const BILL_PAYMENT = BillPaymentCreate.parse({
  ...fields,
  allocations: [{ documentType: 'bill', documentId: DOCUMENT, amount: 1250 }],
});

const ID = RemoteId.parse(PAYMENT_ID);

const writer = <T>(method: T | undefined): T => {
  if (method === undefined) {
    throw new Error('The adapter cannot make this write.');
  }
  return method;
};
const createPayment = writer(payments.create?.bind(payments));
const createBillPayment = writer(billPayments.create?.bind(billPayments));
const voidPayment = writer(payments.void?.bind(payments));
const NOT_FOUND = reply({ Message: 'Not found' }, 404);

async function create(input: PaymentCreate, first = reply(owing())) {
  const { http, sent } = mockHttp([first, reply(answer('AUTHORISED'))]);
  const result = await createPayment(callContext(http), input);
  return { result, sent };
}

describe('Xero payment writes', () => {
  it('reads the document, then puts the payment and maps the answer', async () => {
    const { result, sent } = await create(
      PaymentCreate.parse({ ...PAYMENT, reference: 'Transfer 8' }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: { id: PAYMENT_ID, status: 'posted', amount: 1250 },
    });
    expect(sent.map(request => [request.method, request.url])).toEqual([
      ['GET', expect.stringContaining(`/Invoices/${DOCUMENT}`)],
      ['PUT', expect.stringMatching(/\/Payments$/)],
    ]);
    expect(sent[1]?.body).toEqual({
      kind: 'json',
      value: {
        Payments: [
          {
            Invoice: { InvoiceID: DOCUMENT },
            Account: { AccountID: BANK },
            Date: '2026-01-02',
            Amount: 12.5,
            Reference: 'Transfer 8',
          },
        ],
      },
    });
  });

  it('pays a bill only with a bill payment', async () => {
    const { http, sent } = mockHttp([
      reply(owing({ Type: 'ACCPAY' })),
      reply(
        answer('AUTHORISED', {
          PaymentType: 'ACCPAYPAYMENT',
          Invoice: {
            Type: 'ACCPAY',
            InvoiceID: DOCUMENT,
            CurrencyCode: 'USD',
            Contact: { ContactID: CONTACT },
          },
        }),
      ),
    ]);
    const result = await createBillPayment(callContext(http), BILL_PAYMENT);
    expect(result.ok).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it('answers a document of the other kind as no document of this id', async () => {
    const { result, sent } = await create(
      PAYMENT,
      reply(owing({ Type: 'ACCPAY' })),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'rejected',
        reason: 'other',
        issues: [
          {
            path: 'allocations.0.documentId',
            message: 'No invoice has this id.',
          },
        ],
      },
    });
    expect(sent).toHaveLength(1);
  });

  it('answers an unknown document the same way', async () => {
    const { result, sent } = await create(PAYMENT, NOT_FOUND);
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'rejected',
        issues: [{ path: 'allocations.0.documentId' }],
      },
    });
    expect(sent).toHaveLength(1);
  });

  it('passes on any other failure of the read', async () => {
    const { result } = await create(PAYMENT, reply('', 500));
    expect(result).toMatchObject({ ok: false });
    expect(result.ok || result.error.code).not.toBe('rejected');
  });

  it('refuses another contact and another currency, before anything is sent', async () => {
    const { result, sent } = await create(
      PAYMENT,
      reply(owing({ Contact: { ContactID: OTHER }, CurrencyCode: 'EUR' })),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'rejected',
        reason: 'other',
        issues: [{ path: 'contactId' }, { path: 'currency' }],
      },
    });
    expect(sent).toHaveLength(1);
  });

  it('refuses more than the document still owes', async () => {
    const { result, sent } = await create(
      PAYMENT,
      reply(owing({ AmountDue: 12.49 })),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'rejected',
        reason: 'over_allocated',
        issues: [{ path: 'allocations.0.amount' }],
      },
    });
    expect(sent).toHaveLength(1);
  });

  it('leaves to Xero an amount due that is not in whole cents', async () => {
    const { result, sent } = await create(
      PAYMENT,
      reply(owing({ AmountDue: 12.345 })),
    );
    expect(result.ok).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it('passes on a refusal of the payment by Xero', async () => {
    const { http } = mockHttp([
      reply(owing()),
      reply({ Type: 'ValidationException', Elements: [] }, 400),
    ]);
    const result = await createPayment(callContext(http), PAYMENT);
    expect(result).toMatchObject({ ok: false, error: { code: 'rejected' } });
  });

  it('answers internal for a payment of nothing, which core never lets through', async () => {
    const { result, sent } = await create({ ...PAYMENT, allocations: [] });
    expect(result).toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(sent).toHaveLength(0);
  });

  it('voids by deleting the payment, after reading it', async () => {
    const { http, sent } = mockHttp([
      reply(answer('AUTHORISED')),
      reply(answer('DELETED')),
    ]);
    const result = await voidPayment(callContext(http), ID, {});
    expect(result).toMatchObject({ ok: true, value: { status: 'void' } });
    expect(sent[1]).toMatchObject({
      method: 'POST',
      body: { kind: 'json', value: { Status: 'DELETED' } },
    });
    expect(sent[1]?.url.endsWith(`/Payments/${PAYMENT_ID}`)).toBe(true);
  });

  it('answers the void of an unknown payment as not found', async () => {
    const { http, sent } = mockHttp([NOT_FOUND]);
    const result = await voidPayment(callContext(http), ID, {});
    expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(sent).toHaveLength(1);
  });
});

describe('the body of a payment', () => {
  it('sends the rate as foreign currency per home currency', () => {
    const body = paymentBody(
      PaymentCreate.parse({ ...PAYMENT, exchangeRate: '1.25' }),
      DOCUMENT,
    );
    expect(body).toMatchObject({ ok: true, value: { CurrencyRate: 0.8 } });
  });

  it('leaves out an account that is not given', () => {
    const { accountId: _left, ...rest } = PAYMENT;
    const body = paymentBody(rest, DOCUMENT);
    expect(body.ok && 'Account' in body.value).toBe(false);
  });

  it('refuses an amount in a currency it cannot place', () => {
    const body = paymentBody(
      PaymentCreate.parse({ ...PAYMENT, currency: 'XXX' }),
      DOCUMENT,
    );
    expect(body.ok).toBe(false);
  });
});
