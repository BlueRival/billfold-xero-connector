import { RemoteId } from '@billfold/server';
import type { ListQuery } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  bills,
  creditNotes,
  invoices,
  vendorCredits,
} from '../../../../connectors/xero/src/2.0/document';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the Invoices, CreditNotes and TrackingCategories answers of a demo company call,
// 2026-12-20, with invented values.
const ID = 'd1000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const CATEGORY = 'e1000000-0000-4000-8000-000000000001';
const OPTION = 'e2000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const LINE = 'f1000000-0000-4000-8000-000000000001';

const line = (fields: Fields = {}) => ({
  LineItemID: LINE,
  Description: 'Two loaves',
  Quantity: 2,
  UnitAmount: 6.5,
  LineAmount: 13,
  AccountID: 'a1000000-0000-4000-8000-000000000002',
  TaxType: 'OUTPUT',
  TaxAmount: 1.3,
  Tracking: [],
  ...fields,
});

const common = (fields: Fields) => ({
  Status: 'AUTHORISED',
  Contact: { ContactID: CONTACT },
  Date: MIDNIGHT,
  LineAmountTypes: 'Exclusive',
  LineItems: [line()],
  SubTotal: 13,
  TotalTax: 1.3,
  Total: 14.3,
  CurrencyCode: 'USD',
  UpdatedDateUTC: MIDNIGHT,
  ...fields,
});

const invoice = (fields: Fields = {}) =>
  common({
    Type: 'ACCREC',
    InvoiceID: ID,
    InvoiceNumber: 'INV-0001',
    DueDate: '/Date(1769904000000+0000)/',
    AmountDue: 14.3,
    ...fields,
  });

const credit = (fields: Fields = {}) =>
  common({
    Type: 'ACCRECCREDIT',
    CreditNoteID: ID,
    CreditNoteNumber: 'CN-0001',
    RemainingCredit: 4.3,
    ...fields,
  });

const CATEGORIES = {
  TrackingCategories: [
    {
      TrackingCategoryID: CATEGORY,
      Options: [
        { TrackingOptionID: OPTION, Name: 'North' },
        {
          TrackingOptionID: 'e2000000-0000-4000-8000-000000000002',
          Name: 'South',
        },
      ],
    },
  ],
};

const byName = (option: string) =>
  line({
    Tracking: [
      { TrackingCategoryID: CATEGORY, Name: 'Region', Option: option },
    ],
  });

const listInvoices = async (
  replies: readonly JsonValue[],
  query: ListQuery = {},
) => {
  const { http, sent } = mockHttp(replies.map(body => reply(body)));
  if (invoices.list === undefined) {
    throw new Error('The adapter has no list of invoices.');
  }
  const found = await invoices.list(callContext(http), query);
  return { found, sent, items: found.ok ? found.value.items : [] };
};

const page = (records: readonly JsonValue[], pageCount = 1) => ({
  Invoices: [...records],
  pagination: { page: 1, pageSize: 100, pageCount },
});

describe('the invoices of a Xero organisation', () => {
  it('reads one kind with four decimal places and maps every field', async () => {
    const tracked = line({
      DiscountRate: 10,
      Item: { ItemID: 'b1000000-0000-4000-8000-000000000001' },
      Tracking: [
        {
          TrackingCategoryID: CATEGORY,
          TrackingOptionID: OPTION,
          Option: 'North',
        },
      ],
    });
    const { items, sent } = await listInvoices([
      page([
        invoice({ Reference: 'PO 7', CurrencyRate: 0.8, LineItems: [tracked] }),
      ]),
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.query).toEqual({
      where: 'Type=="ACCREC"',
      unitdp: '4',
      page: '1',
      pageSize: '100',
    });
    expect(items).toEqual([
      {
        id: ID,
        updatedAt: '2026-01-01T00:00:00.000Z',
        status: 'open',
        number: 'INV-0001',
        contactId: CONTACT,
        issueDate: '2026-01-01',
        dueDate: '2026-02-01',
        currency: 'USD',
        exchangeRate: '1.25',
        taxMode: 'exclusive',
        reference: 'PO 7',
        lines: [
          {
            id: 'f1000000-0000-4000-8000-000000000001',
            description: 'Two loaves',
            itemId: 'b1000000-0000-4000-8000-000000000001',
            accountId: 'a1000000-0000-4000-8000-000000000002',
            quantity: '2',
            unitPrice: '6.5',
            discountPercent: '10',
            amount: 1300,
            taxRateId: 'OUTPUT',
            taxAmount: 130,
            tracking: [{ categoryId: CATEGORY, optionId: OPTION }],
          },
        ],
        subtotal: 1300,
        taxTotal: 130,
        total: 1430,
        balance: 1430,
      },
    ]);
  });

  it('maps each status, and leaves out a deleted invoice and one of another type', async () => {
    const { items } = await listInvoices([
      page(
        ['DRAFT', 'SUBMITTED', 'AUTHORISED', 'PAID', 'VOIDED', 'DELETED']
          .map(Status => invoice({ Status }))
          .concat([invoice({ Type: 'ACCPAY' })]),
      ),
    ]);
    expect(items.map(({ status }) => status)).toEqual([
      'draft',
      'awaiting_approval',
      'open',
      'closed',
      'void',
    ]);
  });

  it('maps the tax modes and refuses one it does not know', async () => {
    const { items } = await listInvoices([
      page([
        invoice({ LineAmountTypes: 'Inclusive' }),
        invoice({ LineAmountTypes: 'NoTax' }),
      ]),
    ]);
    expect(items.map(({ taxMode }) => taxMode)).toEqual(['inclusive', 'none']);
    const { found } = await listInvoices([
      page([invoice({ LineAmountTypes: 'Gross' })]),
    ]);
    expect(!found.ok && found.error.code).toBe('response_invalid');
  });

  it('inverts a rate without dropping the zeros of a whole number', async () => {
    const { items } = await listInvoices([
      page([invoice({ CurrencyRate: 0.1 }), invoice({ CurrencyRate: 0.01 })]),
    ]);
    expect(items.map(({ exchangeRate }) => exchangeRate)).toEqual([
      '10',
      '100',
    ]);
  });

  it('refuses an amount with more digits than its currency has', async () => {
    const { found } = await listInvoices([page([invoice({ Total: 14.305 })])]);
    expect(!found.ok && found.error.code).toBe('response_invalid');
  });

  it('turns an option name into its id with one read of the tracking categories', async () => {
    const { items, sent } = await listInvoices([
      page([invoice({ LineItems: [byName('NORTH'), byName('south')] })]),
      CATEGORIES,
    ]);
    expect(sent[1]?.operation).toBe('invoice.tracking');
    expect(sent[1]?.url).toBe(
      'https://api.xero.com/api.xro/2.0/TrackingCategories',
    );
    expect(sent[1]?.query).toEqual({ includeArchived: 'true' });
    expect(
      items[0]?.lines.map(({ tracking }) => tracking[0]?.optionId),
    ).toEqual([OPTION, 'e2000000-0000-4000-8000-000000000002']);
  });

  it('refuses an option name that matches no option or two of them', async () => {
    const twice = {
      TrackingCategories: [
        {
          TrackingCategoryID: CATEGORY,
          Options: [
            { TrackingOptionID: OPTION, Name: 'North' },
            {
              TrackingOptionID: 'e2000000-0000-4000-8000-000000000003',
              Name: 'north',
            },
          ],
        },
      ],
    };
    for (const [option, categories] of [
      ['West', CATEGORIES],
      ['North', twice],
    ] as const) {
      const { found } = await listInvoices([
        page([invoice({ LineItems: [byName(option)] })]),
        categories,
      ]);
      expect(!found.ok && found.error.code).toBe('response_invalid');
    }
  });

  it('passes on a refusal of the tracking categories', async () => {
    const { http } = mockHttp([
      reply(page([invoice({ LineItems: [byName('North')] })])),
      reply({}, 403),
    ]);
    const found = await invoices.list?.(callContext(http), {});
    expect(found?.ok).toBe(false);
  });

  it('gives a cursor to the next page', async () => {
    const { found } = await listInvoices([page([invoice()], 2)]);
    expect(found.ok && found.value.nextCursor).toEqual(expect.any(String));
  });

  it('refuses a cursor it did not give, without a call', async () => {
    const { found, sent } = await listInvoices([], { cursor: 'next' });
    expect(found.ok).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it('reads a line with no tax amount, and refuses a currency that is not a code', async () => {
    const untaxed = Object.fromEntries(
      Object.entries(line()).filter(([name]) => name !== 'TaxAmount'),
    );
    const { items } = await listInvoices([
      page([invoice({ LineItems: [untaxed] })]),
    ]);
    expect(items[0]?.lines[0]).not.toHaveProperty('taxAmount');
    const { found } = await listInvoices([
      page([invoice({ CurrencyCode: 'dollars' })]),
    ]);
    expect(!found.ok && found.error.code).toBe('response_invalid');
  });

  // Seen in a demo company: a credit note line that holds only a description.
  it('reads a line with only a description as a line of no amount', async () => {
    const { items } = await listInvoices([
      page([
        invoice({
          LineItems: [
            { LineItemID: LINE, Description: 'Credit in full', Tracking: [] },
          ],
        }),
      ]),
    ]);
    expect(items[0]?.lines).toEqual([
      { id: LINE, description: 'Credit in full', amount: 0, tracking: [] },
    ]);
  });

  it('reads a document with no lines and a line with no tracking', async () => {
    const bare = Object.fromEntries(
      Object.entries(invoice()).filter(([name]) => name !== 'LineItems'),
    );
    const untracked = Object.fromEntries(
      Object.entries(line()).filter(([name]) => name !== 'Tracking'),
    );
    const { items, sent } = await listInvoices([
      page([bare, invoice({ LineItems: [untracked] })]),
    ]);
    expect(items.map(({ lines }) => lines.length)).toEqual([0, 1]);
    expect(items[1]?.lines[0]?.tracking).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('refuses a tracking that names no option, and a category with no options', async () => {
    const nameless = line({ Tracking: [{ TrackingCategoryID: CATEGORY }] });
    const { found } = await listInvoices([
      page([invoice({ LineItems: [nameless] })]),
      { TrackingCategories: [{ TrackingCategoryID: CATEGORY }] },
    ]);
    expect(!found.ok && found.error.code).toBe('response_invalid');
  });

  it('passes on a refusal of the list and of a read by id', async () => {
    const { http } = mockHttp([reply({}, 403), reply({}, 403)]);
    const ctx = callContext(http);
    const listed = await invoices.list?.(ctx, {});
    const read = await invoices.get?.(ctx, RemoteId.parse(ID));
    expect([listed?.ok, read?.ok]).toEqual([false, false]);
  });

  it('passes on a refusal of the tracking categories when it reads by id', async () => {
    const { http } = mockHttp([
      reply({ Invoices: [invoice({ LineItems: [byName('North')] })] }),
      reply({}, 403),
    ]);
    const read = await invoices.get?.(callContext(http), RemoteId.parse(ID));
    expect(read?.ok).toBe(false);
  });
});

const getOne = async (
  handler: typeof invoices | typeof creditNotes,
  id: string,
  body: JsonValue,
) => {
  const { http, sent } = mockHttp([reply(body)]);
  if (handler.get === undefined) {
    throw new Error('The adapter has no read of a document.');
  }
  return {
    found: await handler.get(callContext(http), RemoteId.parse(id)),
    sent,
  };
};

describe('one document of a Xero organisation', () => {
  // Xero gave a voided invoice AmountDue 0 in a list and its total when read by id (#132).
  it('reads a void document with nothing due or left to use', async () => {
    const voided = { Status: 'VOIDED', AmountDue: 30.6, RemainingCredit: 4.3 };
    const one = await getOne(invoices, ID, { Invoices: [invoice(voided)] });
    const note = await getOne(creditNotes, ID, {
      CreditNotes: [credit(voided)],
    });
    expect(
      [one, note].map(({ found }) => found.ok && found.value.balance),
    ).toEqual([0, 0]);
  });

  it('reads an invoice by its id, and does not find one of another type', async () => {
    const { found, sent } = await getOne(invoices, ID, {
      Invoices: [invoice()],
    });
    expect(sent[0]?.url).toBe(
      `https://api.xero.com/api.xro/2.0/Invoices/${ID}`,
    );
    expect(sent[0]?.query).toEqual({ unitdp: '4' });
    expect(found.ok && found.value.number).toBe('INV-0001');
    const bill = await bills.get?.(
      callContext(mockHttp([reply({ Invoices: [invoice()] })]).http),
      RemoteId.parse(ID),
    );
    expect(bill?.ok === false && bill.error.code).toBe('not_found');
  });

  it('answers not found for an id that cannot name a document, without a call', async () => {
    const { found, sent } = await getOne(invoices, 'INV-0001', {});
    expect(!found.ok && found.error.code).toBe('not_found');
    expect(sent).toHaveLength(0);
  });

  it('reads a credit note with its balance and the allocations that are not deleted', async () => {
    const { found, sent } = await getOne(creditNotes, ID, {
      CreditNotes: [
        credit({
          Allocations: [
            {
              Amount: 10,
              Date: MIDNIGHT,
              Invoice: { InvoiceID: 'd1000000-0000-4000-8000-000000000002' },
            },
            {
              Amount: 1,
              Date: MIDNIGHT,
              Invoice: { InvoiceID: ID },
              IsDeleted: true,
            },
          ],
        }),
      ],
    });
    expect(sent[0]?.url).toBe(
      `https://api.xero.com/api.xro/2.0/CreditNotes/${ID}`,
    );
    expect(found.ok && found.value).toMatchObject({
      number: 'CN-0001',
      balance: 430,
      allocations: [
        {
          documentId: 'd1000000-0000-4000-8000-000000000002',
          amount: 1000,
          date: '2026-01-01',
        },
      ],
    });
    expect(found.ok && found.value).not.toHaveProperty('dueDate');
  });

  it('lists bills and vendor credits by their own types', async () => {
    const lists = [
      [bills, { Invoices: [] }],
      [vendorCredits, { CreditNotes: [credit({ Type: 'ACCPAYCREDIT' })] }],
    ] as const;
    const wheres = [];
    for (const [handler, body] of lists) {
      const { http, sent } = mockHttp([reply(body)]);
      const found = await handler.list?.(callContext(http), {});
      expect(found?.ok).toBe(true);
      wheres.push([sent[0]?.url, sent[0]?.query?.['where']]);
    }
    expect(wheres).toEqual([
      ['https://api.xero.com/api.xro/2.0/Invoices', 'Type=="ACCPAY"'],
      ['https://api.xero.com/api.xro/2.0/CreditNotes', 'Type=="ACCPAYCREDIT"'],
    ]);
  });
});
