// A create sends the key the host gave it, so that it can be sent again without a second record.

import {
  AccountCreate,
  BankTransactionCreate,
  BillCreate,
  BillPaymentCreate,
  ContactCreate,
  CreditNoteCreate,
  EstimateCreate,
  InvoiceCreate,
  ItemCreate,
  JournalEntryCreate,
  PaymentCreate,
  PurchaseOrderCreate,
  RefundCreate,
  VendorRefundCreate,
  TaxRateCreate,
  TrackingCategoryCreate,
  TrackingOptionCreate,
  TransferCreate,
  VendorCreditCreate,
} from '@billfold/server';
import type { CallContext, HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import * as capabilities from '../../src/2.0/capabilities';
import { accounts } from '../../src/2.0/account';
import { bankTransactions } from '../../src/2.0/bank-transaction';
import { contacts } from '../../src/2.0/contact';
import { items } from '../../src/2.0/item';
import {
  bills,
  creditNotes,
  invoices,
  vendorCredits,
} from '../../src/2.0/document';
import { journalEntries } from '../../src/2.0/journal';
import { billPayments, payments } from '../../src/2.0/payment';
import { purchaseOrders } from '../../src/2.0/purchase-order';
import { estimates } from '../../src/2.0/quote';
import { refunds, vendorRefunds } from '../../src/2.0/refund';
import { taxRates } from '../../src/2.0/tax';
import { categories, options as trackingOptions } from '../../src/2.0/tracking';
import { transfers } from '../../src/2.0/transfer';
import { callContext, mockHttp, reply } from '../mock';

const KEY = 'order-7_a';
const options = { key: KEY };
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const DOCUMENT = 'd1000000-0000-4000-8000-000000000001';
const SECOND = 'd1000000-0000-4000-8000-000000000002';
const CREDIT = 'd3000000-0000-4000-8000-000000000001';
const ACCOUNT = 'a1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

// Answers shaped as those of the demo company on 2026-12-25, with invented values.
const USED = reply(
  {
    Title: 'BadRequest',
    Status: 400,
    Detail: `Idempotency Key: ${KEY} is used with a different request.`,
  },
  400,
);
const UNUSED = reply(
  { ErrorNumber: 17, Type: 'NoDataProcessedException', Message: 'No data' },
  400,
);
const REFUSED = reply({ ErrorNumber: 10, Type: 'ValidationException' }, 400);
const LOST = reply({}, 503);

const NAMED = reply({ Contacts: [{ ContactID: CONTACT }] });
const owing = (due: number, type = 'ACCREC') =>
  reply({
    Invoices: [
      {
        Type: type,
        Contact: { ContactID: CONTACT },
        CurrencyCode: 'USD',
        AmountDue: due,
      },
    ],
  });

const SALE = {
  post: true,
  contactId: CONTACT,
  issueDate: '2026-01-05',
  currency: 'USD',
  taxMode: 'none',
  lines: [{ description: 'Work', amount: 2000, tracking: [] }],
};
const CATEGORY = 'd1000000-0000-4000-8000-000000000001';
const PAID = {
  contactId: CONTACT,
  date: '2026-01-02',
  currency: 'USD',
  amount: 1250,
  accountId: ACCOUNT,
};
const put = (documentType: string) => [
  { documentType, documentId: DOCUMENT, amount: 1250 },
];
const PAYMENT = PaymentCreate.parse({ ...PAID, allocations: put('invoice') });
const left = (type: string) =>
  reply({
    CreditNotes: [
      {
        Type: type,
        Contact: { ContactID: CONTACT },
        CurrencyCode: 'USD',
        RemainingCredit: 20,
      },
    ],
  });
const LINE = { accountId: ACCOUNT, amount: 500, tracking: [] };
const BANKED = {
  direction: 'spent',
  accountId: ACCOUNT,
  contactId: 'c1000000-0000-4000-8000-000000000001',
  date: '2026-01-01',
  currency: 'USD',
  taxMode: 'none',
  lines: [LINE],
};

type Create = (ctx: CallContext) => Promise<object | undefined>;

// Each create, with the answers to the reads that come before its write.
const CREATES: readonly (readonly [string, Create, readonly HttpResponse[]])[] =
  [
    [
      'TRACKING_CATEGORY',
      async ctx =>
        await categories.create?.(
          ctx,
          TrackingCategoryCreate.parse({ name: 'Region', kind: 'custom' }),
          options,
        ),
      [],
    ],
    [
      'TRACKING_OPTION',
      async ctx =>
        await trackingOptions.create?.(
          ctx,
          TrackingOptionCreate.parse({ categoryId: CATEGORY, name: 'North' }),
          options,
        ),
      [
        reply({
          TrackingCategories: [
            { TrackingCategoryID: CATEGORY, Name: 'Region', Status: 'ACTIVE' },
          ],
        }),
      ],
    ],
    [
      'TAX_RATE',
      async ctx =>
        await taxRates.create?.(
          ctx,
          TaxRateCreate.parse({
            name: 'Reduced',
            ratePercent: '5',
            reportedLikeId: 'OUTPUT2',
          }),
          options,
        ),
      [
        reply({
          TaxRates: [
            {
              Name: 'Standard',
              TaxType: 'OUTPUT2',
              ReportTaxType: 'OUTPUT',
              Status: 'ACTIVE',
              EffectiveRate: 20,
            },
          ],
        }),
      ],
    ],
    [
      'ACCOUNT',
      async ctx =>
        await accounts.create?.(
          ctx,
          AccountCreate.parse({ name: 'Fees', code: '215', type: 'income' }),
          options,
        ),
      [],
    ],
    [
      'ITEM',
      async ctx =>
        await items.create?.(
          ctx,
          ItemCreate.parse({
            name: 'Bag',
            code: 'BAG-1',
            type: 'non_inventory',
          }),
          options,
        ),
      [reply({ Accounts: [] })],
    ],
    [
      'CONTACT',
      async ctx =>
        await contacts.create?.(
          ctx,
          ContactCreate.parse({
            name: 'Acme',
            isCustomer: false,
            isVendor: false,
            addresses: [],
          }),
          options,
        ),
      [],
    ],
    [
      'INVOICE',
      async ctx =>
        await invoices.create?.(ctx, InvoiceCreate.parse(SALE), options),
      [NAMED],
    ],
    [
      'BILL',
      async ctx => await bills.create?.(ctx, BillCreate.parse(SALE), options),
      [NAMED],
    ],
    [
      'CREDIT_NOTE',
      async ctx =>
        await creditNotes.create?.(ctx, CreditNoteCreate.parse(SALE), options),
      [NAMED],
    ],
    [
      'VENDOR_CREDIT',
      async ctx =>
        await vendorCredits.create?.(
          ctx,
          VendorCreditCreate.parse(SALE),
          options,
        ),
      [NAMED],
    ],
    [
      'ESTIMATE',
      async ctx =>
        await estimates.create?.(ctx, EstimateCreate.parse(SALE), options),
      [NAMED],
    ],
    [
      'PURCHASE_ORDER',
      async ctx =>
        await purchaseOrders.create?.(
          ctx,
          PurchaseOrderCreate.parse(SALE),
          options,
        ),
      [NAMED],
    ],
    [
      'BANK_TRANSACTION',
      async ctx =>
        await bankTransactions.create?.(
          ctx,
          BankTransactionCreate.parse(BANKED),
          options,
        ),
      [
        reply({ Accounts: [{ Type: 'BANK' }] }),
        NAMED,
        reply({ Accounts: [{}] }),
      ],
    ],
    [
      'TRANSFER',
      async ctx =>
        await transfers.create?.(
          ctx,
          TransferCreate.parse({
            date: '2026-01-01',
            amount: 2000,
            fromAccountId: ACCOUNT,
            toAccountId: SECOND,
            currency: 'USD',
          }),
          options,
        ),
      [
        reply({
          Accounts: [ACCOUNT, SECOND].map(id => ({
            AccountID: id,
            CurrencyCode: 'USD',
          })),
        }),
      ],
    ],
    [
      'PAYMENT',
      async ctx => await payments.create?.(ctx, PAYMENT, options),
      [owing(20)],
    ],
    [
      'BILL_PAYMENT',
      async ctx =>
        await billPayments.create?.(
          ctx,
          BillPaymentCreate.parse({ ...PAID, allocations: put('bill') }),
          options,
        ),
      [owing(20, 'ACCPAY')],
    ],
    [
      'REFUND',
      async ctx =>
        await refunds.create?.(
          ctx,
          RefundCreate.parse({ ...PAID, allocations: put('credit_note') }),
          options,
        ),
      [left('ACCRECCREDIT')],
    ],
    [
      'VENDOR_REFUND',
      async ctx =>
        await vendorRefunds.create?.(
          ctx,
          VendorRefundCreate.parse({
            ...PAID,
            allocations: put('vendor_credit'),
          }),
          options,
        ),
      [left('ACCPAYCREDIT')],
    ],
    [
      'JOURNAL_ENTRY',
      async ctx =>
        await journalEntries.create?.(
          ctx,
          JournalEntryCreate.parse({
            date: '2026-01-01',
            currency: 'USD',
            memo: 'Accrual',
            lines: [
              { ...LINE, side: 'debit' },
              { ...LINE, side: 'credit' },
            ],
            post: false,
          }),
          options,
        ),
      [
        reply({ Organisations: [{ Name: 'Demo', BaseCurrency: 'USD' }] }),
        reply({ Accounts: [{ AccountID: ACCOUNT }] }),
      ],
    ],
  ];

const keysOf = ({ sent }: ReturnType<typeof mockHttp>) =>
  sent
    .filter(({ method }) => method === 'PUT')
    .map(({ headers }) => headers?.['idempotency-key']);

describe('a create with a key', () => {
  it.each(CREATES)('sends it for a new %s', async (_type, create, reads) => {
    const mock = mockHttp(reads);
    await create(callContext(mock.http));
    expect(keysOf(mock)).toEqual([KEY]);
  });

  it('is offered for every type that can be created', () => {
    const keyed = Object.entries(capabilities).flatMap(([type, can]) =>
      'createKeySeconds' in can ? [type] : [],
    );
    expect(new Set(keyed)).toEqual(new Set(CREATES.map(([type]) => type)));
  });

  it('is refused by its name when it came before with other input', async () => {
    const { http } = mockHttp([owing(20), USED]);
    expect(
      await payments.create?.(callContext(http), PAYMENT, options),
    ).toMatchObject({
      error: { code: 'validation_failed', issues: [{ path: 'key' }] },
    });
  });
});

const pay = async (...answers: readonly HttpResponse[]) => {
  const mock = mockHttp([owing(0), ...answers]);
  const ctx = callContext(mock.http);
  const result = await payments.create?.(ctx, PAYMENT, options);
  return { result, mock };
};

// The first payment lowered what the invoice owes, so the same create looks like too much.
describe('a payment sent again after its answer was lost', () => {
  it('is sent when its key was used before, which gives the first payment', async () => {
    const saved = reply({
      Payments: [
        {
          PaymentID: 'f1000000-0000-4000-8000-000000000001',
          Date: MIDNIGHT,
          Amount: 12.5,
          CurrencyRate: 1,
          PaymentType: 'ACCRECPAYMENT',
          Status: 'AUTHORISED',
          UpdatedDateUTC: MIDNIGHT,
          Account: { AccountID: ACCOUNT },
          Invoice: {
            Type: 'ACCREC',
            InvoiceID: DOCUMENT,
            CurrencyCode: 'USD',
            Contact: { ContactID: CONTACT },
          },
        },
      ],
    });
    const { result, mock } = await pay(USED, saved);
    expect(result).toMatchObject({ ok: true, value: { amount: 1250 } });
    expect(mock.sent[1]?.body).toEqual({ kind: 'json', value: {} });
    expect(keysOf(mock)).toEqual([KEY, KEY]);
  });

  it('is refused when its key is new', async () => {
    const { result, mock } = await pay(UNUSED);
    expect(result).toMatchObject({
      error: { code: 'rejected', reason: 'over_allocated' },
    });
    expect(mock.sent).toHaveLength(2);
  });

  // To say "refused" here would make the host take a new key, and pay twice.
  it('passes on that the answer is not known', async () => {
    const { result } = await pay(LOST);
    expect(result).toMatchObject({ error: { code: 'unavailable' } });
  });
});

const credit = (status: string) =>
  reply({
    CreditNotes: [
      {
        Type: 'ACCRECCREDIT',
        CreditNoteID: CREDIT,
        Status: status,
        Contact: { ContactID: CONTACT },
        Date: MIDNIGHT,
        LineAmountTypes: 'NoTax',
        LineItems: [{ Description: 'Work', LineAmount: 20, Tracking: [] }],
        SubTotal: 20,
        TotalTax: 0,
        Total: 20,
        RemainingCredit: 10,
        CurrencyCode: 'USD',
        UpdatedDateUTC: MIDNIGHT,
      },
    ],
  });

describe('a credit with a key that is used on documents', () => {
  const INPUT = CreditNoteCreate.parse({
    ...SALE,
    allocations: [
      { documentId: DOCUMENT, amount: 500 },
      { documentId: SECOND, amount: 500 },
    ],
  });
  const allocated = reply({ Allocations: [{ AllocationID: 'x' }] });
  const UNTIL_USED = [owing(20), owing(20), NAMED, credit('AUTHORISED')];
  const make = async (answers: readonly HttpResponse[]) => {
    const mock = mockHttp(answers);
    const ctx = callContext(mock.http);
    const result = await creditNotes.create?.(ctx, INPUT, options);
    return { result, mock };
  };

  it('has a key of its own for each allocation', async () => {
    const { result, mock } = await make([
      ...UNTIL_USED,
      allocated,
      allocated,
      credit('AUTHORISED'),
    ]);
    expect(result).toMatchObject({ ok: true });
    expect(keysOf(mock)).toEqual([KEY, `${KEY}.0`, `${KEY}.1`]);
  });

  // The key would answer the voided credit as the first answer had it: posted.
  it('is left for the host to send again when an allocation is not answered', async () => {
    const { result, mock } = await make([...UNTIL_USED, allocated, LOST]);
    expect(result).toMatchObject({ error: { code: 'unavailable' } });
    expect(mock.sent).toHaveLength(6);
  });

  it('is undone when an allocation is refused', async () => {
    const { result, mock } = await make([
      ...UNTIL_USED,
      REFUSED,
      credit('AUTHORISED'),
      credit('VOIDED'),
    ]);
    expect(result).toMatchObject({ error: { code: 'rejected' } });
    expect(mock.sent.at(-1)).toMatchObject({
      method: 'POST',
      body: { value: { CreditNotes: [{ Status: 'VOIDED' }] } },
    });
  });
});
