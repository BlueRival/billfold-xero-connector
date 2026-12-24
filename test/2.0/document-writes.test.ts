import {
  CreditNoteCreate,
  DocumentLineWrite,
  InvoiceCreate,
  InvoiceUpdate,
  RemoteId,
} from '@billfold/server';
import type { HttpRequest, JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  creditNotes,
  invoices,
} from '../../../../connectors/xero/src/2.0/document';
import { callContext, mockHttp, reply } from '../mock';

// Bodies and answers shaped as sandbox calls of 2026-12-20, with invented values.
const ID = 'd1000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const ACCOUNT = 'a1000000-0000-4000-8000-000000000002';
const ITEM = 'b1000000-0000-4000-8000-000000000001';
const CATEGORY = 'e1000000-0000-4000-8000-000000000001';
const OPTION = 'e2000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const answer = (status: string, fields: Fields = {}) => ({
  Invoices: [
    {
      Type: 'ACCREC',
      InvoiceID: ID,
      InvoiceNumber: 'INV-0001',
      Status: status,
      Contact: { ContactID: CONTACT },
      Date: MIDNIGHT,
      DueDate: MIDNIGHT,
      LineAmountTypes: 'Exclusive',
      LineItems: [
        {
          Description: 'Hours',
          Quantity: 2,
          UnitAmount: 10,
          LineAmount: 20,
          AccountID: ACCOUNT,
          Tracking: [],
        },
      ],
      SubTotal: 20,
      TotalTax: 0,
      Total: 20,
      AmountDue: 20,
      CurrencyCode: 'USD',
      UpdatedDateUTC: MIDNIGHT,
      ...fields,
    },
  ],
});

const LINE = DocumentLineWrite.parse({
  description: 'Hours',
  accountId: ACCOUNT,
  quantity: '2',
  unitPrice: '10',
  discountPercent: '10',
  amount: 1800,
  taxRateId: 'OUTPUT',
  taxAmount: 167,
  tracking: [{ categoryId: CATEGORY, optionId: OPTION }],
});

const INVOICE = InvoiceCreate.parse({
  number: 'INV-0001',
  contactId: CONTACT,
  issueDate: '2026-01-05',
  dueDate: '2026-02-05',
  currency: 'USD',
  exchangeRate: '1.25',
  taxMode: 'exclusive',
  reference: 'PO 7',
  lines: [LINE],
  post: true,
});

// The reads of the contact, account, tax rate and tracking category that INVOICE names, before
// it is written (references.ts).
const CONTACT_READ = reply({ Contacts: [{ ContactID: CONTACT }] });
const NAMED = [
  CONTACT_READ,
  reply({ Accounts: [{ AccountID: ACCOUNT }] }),
  reply({ TaxRates: [{ TaxType: 'OUTPUT' }] }),
  reply({ TrackingCategories: [{ Options: [{ TrackingOptionID: OPTION }] }] }),
];

const bodyOf = (request: HttpRequest | undefined) =>
  request?.body?.kind === 'json' ? request.body.value : undefined;

const writer = <T>(method: T | undefined): T => {
  if (method === undefined) {
    throw new Error('The adapter cannot make this write.');
  }
  return method;
};

const ref = (id: string) => RemoteId.parse(id);

const changeInvoice = async (
  replies: readonly JsonValue[],
  fields: JsonValue,
) => {
  const changes = InvoiceUpdate.parse(fields);
  const { http, sent } = mockHttp(replies.map(body => reply(body)));
  const found = await writer(invoices.update?.bind(invoices))(
    callContext(http),
    ref(ID),
    changes,
    {},
  );
  return { found, sent };
};

describe('creating a document in a Xero organisation', () => {
  it('puts a posted invoice with every field and maps the answer', async () => {
    const { http, sent } = mockHttp([...NAMED, reply(answer('AUTHORISED'))]);
    const found = await writer(invoices.create?.bind(invoices))(
      callContext(http),
      INVOICE,
    );
    expect(found.ok ? found.value.status : found.error).toBe('open');
    expect(sent.map(({ url }) => url.split('/2.0/')[1])).toEqual([
      `Contacts/${CONTACT}`,
      `Accounts/${ACCOUNT}`,
      'TaxRates/OUTPUT',
      `TrackingCategories/${CATEGORY}`,
      'Invoices',
    ]);
    const put = sent[NAMED.length];
    expect(put).toMatchObject({ method: 'PUT', query: { unitdp: '4' } });
    expect(bodyOf(put)).toEqual({
      Invoices: [
        {
          Type: 'ACCREC',
          InvoiceNumber: 'INV-0001',
          Contact: { ContactID: CONTACT },
          Date: '2026-01-05',
          DueDate: '2026-02-05',
          CurrencyCode: 'USD',
          CurrencyRate: 0.8,
          LineAmountTypes: 'Exclusive',
          Reference: 'PO 7',
          Status: 'AUTHORISED',
          LineItems: [
            {
              Description: 'Hours',
              AccountID: ACCOUNT,
              Quantity: 2,
              UnitAmount: 10,
              DiscountRate: 10,
              LineAmount: 18,
              TaxType: 'OUTPUT',
              TaxAmount: 1.67,
              Tracking: [
                { TrackingCategoryID: CATEGORY, TrackingOptionID: OPTION },
              ],
            },
          ],
        },
      ],
    });
  });

  it('names an item by its code, read once for each item', async () => {
    const item = { Items: [{ ItemID: ITEM, Code: 'PM-BR' }] };
    const { http, sent } = mockHttp([
      CONTACT_READ,
      reply(item),
      reply(answer('AUTHORISED')),
    ]);
    const line = DocumentLineWrite.parse({
      itemId: ITEM,
      amount: 1000,
      tracking: [],
    });
    await writer(invoices.create?.bind(invoices))(callContext(http), {
      ...INVOICE,
      lines: [line, line],
    });
    expect(
      sent.map(({ method, url }) => [method, url.split('/2.0/')[1]]),
    ).toEqual([
      ['GET', `Contacts/${CONTACT}`],
      ['GET', `Items/${ITEM}`],
      ['PUT', 'Invoices'],
    ]);
    const lines = { ItemCode: 'PM-BR', LineAmount: 10 };
    expect(bodyOf(sent[2])).toMatchObject({
      Invoices: [{ LineItems: [lines, lines] }],
    });
  });

  it('refuses an item that is not there, by its line, and writes nothing', async () => {
    const { http, sent } = mockHttp([...NAMED, reply({}, 404)]);
    const item = DocumentLineWrite.parse({
      itemId: ITEM,
      amount: 1000,
      tracking: [],
    });
    const found = await writer(invoices.create?.bind(invoices))(
      callContext(http),
      {
        ...INVOICE,
        lines: [LINE, item],
      },
    );
    expect(found.ok ? undefined : found.error).toMatchObject({
      code: 'rejected',
      reason: 'other',
      issues: [{ path: 'lines.1.itemId' }],
    });
    expect(sent).toHaveLength(NAMED.length + 1);
  });

  it('hands on any other failure of the item read, and writes nothing', async () => {
    const { http, sent } = mockHttp([CONTACT_READ, reply({}, 403)]);
    const item = DocumentLineWrite.parse({
      itemId: ITEM,
      amount: 1000,
      tracking: [],
    });
    const found = await writer(invoices.create?.bind(invoices))(
      callContext(http),
      {
        ...INVOICE,
        lines: [item],
      },
    );
    expect(found.ok ? undefined : found.error.code).toBe('permission_denied');
    expect(sent[1]?.url).toMatch(new RegExp(`/Items/${ITEM}$`));
    expect(sent).toHaveLength(2);
  });

  it('puts a draft credit note to its own endpoint, with only what is given', async () => {
    const credit = CreditNoteCreate.parse({
      contactId: CONTACT,
      issueDate: '2026-01-05',
      currency: 'JPY',
      taxMode: 'none',
      lines: [{ description: 'Note', amount: 0, tracking: [] }],
      post: false,
    });
    const { http, sent } = mockHttp([CONTACT_READ, reply({}, 599)]);
    await writer(creditNotes.create?.bind(creditNotes))(
      callContext(http),
      credit,
    );
    expect(sent[1]?.url).toMatch(/\/CreditNotes$/);
    expect(bodyOf(sent[1])).toEqual({
      CreditNotes: [
        {
          Type: 'ACCRECCREDIT',
          Contact: { ContactID: CONTACT },
          Date: '2026-01-05',
          CurrencyCode: 'JPY',
          LineAmountTypes: 'NoTax',
          Status: 'DRAFT',
          // Under NoTax a line without a tax rate names the no-tax type (#128).
          LineItems: [
            {
              Description: 'Note',
              LineAmount: 0,
              TaxType: 'NONE',
              Tracking: [],
            },
          ],
        },
      ],
    });
  });

  it('answers a refusal of the organisation as rejected, on create and on delete', async () => {
    const refusal = reply(
      { ErrorNumber: 10, Type: 'ValidationException' },
      400,
    );
    const { http } = mockHttp([
      ...NAMED,
      refusal,
      reply(answer('AUTHORISED')),
      refusal,
    ]);
    const ctx = callContext(http);
    const made = await writer(invoices.create?.bind(invoices))(ctx, INVOICE);
    const gone = await writer(invoices.delete?.bind(invoices))(
      ctx,
      ref(ID),
      {},
    );
    expect(
      [made, gone].map(found => (found.ok ? 'ok' : found.error.code)),
    ).toEqual(['rejected', 'rejected']);
  });

  it('hands on a failed read of the tracking options that the answer needs', async () => {
    const line = {
      Description: 'Fee',
      LineAmount: 10,
      Tracking: [
        { TrackingCategoryID: CATEGORY, Name: 'Region', Option: 'North' },
      ],
    };
    const { http, sent } = mockHttp([
      ...NAMED,
      reply(answer('AUTHORISED', { LineItems: [line] })),
      reply({}, 403),
    ]);
    const found = await writer(invoices.create?.bind(invoices))(
      callContext(http),
      INVOICE,
    );
    expect(found.ok ? undefined : found.error.code).toBe('permission_denied');
    expect(sent[NAMED.length + 1]?.url).toMatch(/TrackingCategories/);
  });
});

describe('changing a document in a Xero organisation', () => {
  it('reads it first, then posts only the changes, in its own currency', async () => {
    const { found, sent } = await changeInvoice(
      [answer('DRAFT', { CurrencyCode: 'JPY' }), answer('AUTHORISED')],
      {
        lines: [{ description: 'Fee', amount: 500, tracking: [] }],
        post: true,
      },
    );
    expect(found.ok ? found.value.status : found.error).toBe('open');
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'POST']);
    expect(sent[1]?.url).toMatch(new RegExp(`/Invoices/${ID}$`));
    expect(bodyOf(sent[1])).toEqual({
      Invoices: [
        {
          Status: 'AUTHORISED',
          LineItems: [{ Description: 'Fee', LineAmount: 500, Tracking: [] }],
        },
      ],
    });
  });

  it('names the no-tax type on untaxed lines of a document that has no tax', async () => {
    const there = answer('DRAFT', { LineAmountTypes: 'NoTax' });
    const { sent } = await changeInvoice([there, there], {
      lines: [{ description: 'Fee', amount: 500, tracking: [] }],
    });
    expect(bodyOf(sent[1])).toEqual({
      Invoices: [
        {
          LineItems: [
            {
              Description: 'Fee',
              LineAmount: 5,
              TaxType: 'NONE',
              Tracking: [],
            },
          ],
        },
      ],
    });
  });

  it('follows the tax mode of the change over the one there', async () => {
    const there = answer('DRAFT', { LineAmountTypes: 'NoTax' });
    const { sent } = await changeInvoice([there, there], {
      taxMode: 'exclusive',
      lines: [{ description: 'Fee', amount: 500, tracking: [] }],
    });
    expect(bodyOf(sent[1])).toEqual({
      Invoices: [
        {
          LineAmountTypes: 'Exclusive',
          LineItems: [{ Description: 'Fee', LineAmount: 5, Tracking: [] }],
        },
      ],
    });
  });

  it('leaves the lines alone when the change names none', async () => {
    const { sent } = await changeInvoice([answer('DRAFT'), answer('DRAFT')], {
      reference: 'PO 8',
    });
    expect(bodyOf(sent[1])).toEqual({ Invoices: [{ Reference: 'PO 8' }] });
  });

  // A read by id of a deleted document answers it, with its status.
  it('changes nothing when the document is deleted', async () => {
    const { found, sent } = await changeInvoice([answer('DELETED')], {
      reference: 'PO 8',
    });
    expect(found.ok ? undefined : found.error.code).toBe('not_found');
    expect(sent).toHaveLength(1);
  });
});

describe('voiding and deleting a document in a Xero organisation', () => {
  it('voids a posted document and answers it void', async () => {
    const { http, sent } = mockHttp([
      reply(answer('AUTHORISED')),
      reply(answer('VOIDED')),
    ]);
    const found = await writer(invoices.void?.bind(invoices))(
      callContext(http),
      ref(ID),
      {},
    );
    expect(found.ok ? found.value.status : found.error).toBe('void');
    expect(sent[1]).toMatchObject({ method: 'POST' });
    expect(bodyOf(sent[1])).toEqual({ Invoices: [{ Status: 'VOIDED' }] });
  });

  it('deletes a draft, and answers not_found for one already deleted', async () => {
    const { http, sent } = mockHttp([
      reply(answer('DRAFT')),
      reply(answer('DELETED')),
      reply(answer('DELETED')),
    ]);
    const remove = writer(invoices.delete?.bind(invoices));
    expect((await remove(callContext(http), ref(ID), {})).ok).toBe(true);
    expect(bodyOf(sent[1])).toEqual({ Invoices: [{ Status: 'DELETED' }] });
    const again = await remove(callContext(http), ref(ID), {});
    expect(again.ok ? undefined : again.error.code).toBe('not_found');
    expect(sent).toHaveLength(3);
  });

  it('sends nothing for an id that is not a Xero id', async () => {
    const { http, sent } = mockHttp([]);
    const found = await writer(invoices.void?.bind(invoices))(
      callContext(http),
      ref('INV-0001'),
      {},
    );
    expect(found.ok ? undefined : found.error.code).toBe('not_found');
    expect(sent).toEqual([]);
  });
});
