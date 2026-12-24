import { CreditNoteCreate, VendorCreditCreate } from '@billfold/server';
import type {
  HttpRequest,
  JsonValue,
  LogFields,
} from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  creditNotes,
  vendorCredits,
} from '../../../../connectors/xero/src/2.0/document';
import { callContext, mockHttp, reply } from '../mock';

// Bodies and answers shaped as sandbox calls of 2026-12-20, with invented values.
const CREDIT = 'd3000000-0000-4000-8000-000000000001';
const FIRST = 'd1000000-0000-4000-8000-000000000001';
const SECOND = 'd1000000-0000-4000-8000-000000000002';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const OTHER = 'c1000000-0000-4000-8000-000000000002';
const ALLOCATION = 'a9000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const owing = (fields: Fields = {}) =>
  reply({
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

const credit = (status: string, fields: Fields = {}) =>
  reply({
    CreditNotes: [
      {
        Type: 'ACCRECCREDIT',
        CreditNoteID: CREDIT,
        CreditNoteNumber: 'CN-0001',
        Status: status,
        Contact: { ContactID: CONTACT },
        Date: MIDNIGHT,
        LineAmountTypes: 'NoTax',
        LineItems: [{ Description: 'Refund', LineAmount: 20, Tracking: [] }],
        SubTotal: 20,
        TotalTax: 0,
        Total: 20,
        RemainingCredit: 20,
        CurrencyCode: 'USD',
        UpdatedDateUTC: MIDNIGHT,
        ...fields,
      },
    ],
  });

const allocated = (id = ALLOCATION) =>
  reply({ Allocations: [{ AllocationID: id, Amount: 1, Date: MIDNIGHT }] });

const allocationsOf = (
  ...pairs: readonly (readonly [string, number])[]
): readonly { documentId: string; amount: number }[] =>
  pairs.map(([documentId, amount]) => ({ documentId, amount }));

const input = (fields: Fields = {}) =>
  CreditNoteCreate.parse({
    contactId: CONTACT,
    issueDate: '2026-01-05',
    currency: 'USD',
    taxMode: 'none',
    lines: [{ description: 'Refund', amount: 2000, tracking: [] }],
    post: true,
    allocations: allocationsOf([FIRST, 500]),
    ...fields,
  });

const writer = <T>(method: T | undefined): T => {
  if (method === undefined) {
    throw new Error('The adapter cannot make this write.');
  }
  return method;
};
const createCredit = writer(creditNotes.create?.bind(creditNotes));
const createVendorCredit = writer(vendorCredits.create?.bind(vendorCredits));

const steps = (sent: readonly HttpRequest[]) =>
  sent.map(
    request => `${request.method} ${request.url.replace(/^.*\/2\.0\//, '')}`,
  );
const bodyOf = (request: HttpRequest | undefined) =>
  request?.body?.kind === 'json' ? request.body.value : undefined;

// The read of the contact the credit names, before it is written (references.ts).
const NAMED = reply({ Contacts: [{ ContactID: CONTACT }] });

const REFUSAL = reply({ ErrorNumber: 10, Type: 'ValidationException' }, 400);

const rejected = (reason: string, path: string) => ({
  ok: false,
  error: { code: 'rejected', reason, issues: [{ path }] },
});

describe('using a new Xero credit on documents', () => {
  it('reads each document, creates the credit, uses it on each, and answers it read again', async () => {
    const { http, sent } = mockHttp([
      owing(),
      owing(),
      NAMED,
      credit('AUTHORISED'),
      allocated(),
      allocated(),
      credit('AUTHORISED', { RemainingCredit: 2 }),
    ]);
    const result = await createCredit(
      callContext(http),
      input({ allocations: allocationsOf([FIRST, 500], [SECOND, 1300]) }),
    );
    expect(steps(sent)).toEqual([
      `GET Invoices/${FIRST}`,
      `GET Invoices/${SECOND}`,
      `GET Contacts/${CONTACT}`,
      'PUT CreditNotes',
      `PUT CreditNotes/${CREDIT}/Allocations`,
      `PUT CreditNotes/${CREDIT}/Allocations`,
      `GET CreditNotes/${CREDIT}`,
    ]);
    expect(bodyOf(sent[5])).toEqual({
      Allocations: [{ Amount: 13, Invoice: { InvoiceID: SECOND } }],
    });
    expect(result).toMatchObject({ ok: true, value: { balance: 200 } });
  });

  it('refuses allocations on a draft, and sends nothing', async () => {
    const { http, sent } = mockHttp([]);
    const result = await createCredit(
      callContext(http),
      input({ post: false }),
    );
    expect(result).toMatchObject(rejected('other', 'allocations'));
    expect(sent).toEqual([]);
  });

  it('refuses a document that is not there by its allocation, and writes nothing', async () => {
    const { http, sent } = mockHttp([owing(), reply({}, 404)]);
    const result = await createCredit(
      callContext(http),
      input({ allocations: allocationsOf([FIRST, 500], [SECOND, 500]) }),
    );
    expect(result).toMatchObject(rejected('other', 'allocations.1.documentId'));
    expect(steps(sent)).toEqual([
      `GET Invoices/${FIRST}`,
      `GET Invoices/${SECOND}`,
    ]);
  });

  it('counts earlier allocations to the same document, read once, against what it owes', async () => {
    const { http, sent } = mockHttp([owing()]);
    const result = await createCredit(
      callContext(http),
      input({ allocations: allocationsOf([FIRST, 1500], [FIRST, 1000]) }),
    );
    expect(result).toMatchObject(
      rejected('over_allocated', 'allocations.1.amount'),
    );
    expect(sent).toHaveLength(1);
  });

  it('refuses a document of another contact', async () => {
    const { http } = mockHttp([owing({ Contact: { ContactID: OTHER } })]);
    const result = await createCredit(callContext(http), input());
    expect(result).toMatchObject(rejected('other', 'contactId'));
  });

  it('uses a vendor credit on bills only', async () => {
    const { http } = mockHttp([owing()]);
    const result = await createVendorCredit(
      callContext(http),
      VendorCreditCreate.parse(input()),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'rejected',
        issues: [
          { path: 'allocations.0.documentId', message: 'No bill has this id.' },
        ],
      },
    });
  });

  it('refuses an unknown currency before any call', async () => {
    const { http, sent } = mockHttp([]);
    const result = await createCredit(
      callContext(http),
      input({ currency: 'XXX' }),
    );
    expect(result.ok).toBe(false);
    expect(sent).toEqual([]);
  });

  it('voids the new credit when the allocations are more than it', async () => {
    const { http, sent } = mockHttp([
      owing(),
      owing(),
      NAMED,
      credit('AUTHORISED'),
      credit('AUTHORISED'),
      credit('VOIDED'),
    ]);
    const result = await createCredit(
      callContext(http),
      input({ allocations: allocationsOf([FIRST, 1500], [SECOND, 1000]) }),
    );
    expect(result).toMatchObject(rejected('over_allocated', 'allocations'));
    expect(steps(sent).slice(4)).toEqual([
      `GET CreditNotes/${CREDIT}`,
      `POST CreditNotes/${CREDIT}`,
    ]);
    expect(bodyOf(sent[5])).toEqual({ CreditNotes: [{ Status: 'VOIDED' }] });
  });

  it('deletes the allocations made and voids the credit when one fails, and answers the failure', async () => {
    const { http, sent } = mockHttp([
      owing(),
      owing(),
      NAMED,
      credit('AUTHORISED'),
      allocated(),
      REFUSAL,
      reply({ Allocations: [] }),
      credit('AUTHORISED'),
      credit('VOIDED'),
    ]);
    const result = await createCredit(
      callContext(http),
      input({ allocations: allocationsOf([FIRST, 500], [SECOND, 500]) }),
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'rejected' } });
    expect(steps(sent).slice(6)).toEqual([
      `DELETE CreditNotes/${CREDIT}/Allocations/${ALLOCATION}`,
      `GET CreditNotes/${CREDIT}`,
      `POST CreditNotes/${CREDIT}`,
    ]);
    expect(sent[6]?.retrySafe).toBe(false);
  });

  it('logs a credit it could not undo, leaves it, and answers the failure', async () => {
    const warnings: [string, LogFields][] = [];
    const { http, sent } = mockHttp([
      owing(),
      owing(),
      NAMED,
      credit('AUTHORISED'),
      allocated(),
      reply({}, 400),
      reply({}, 400),
    ]);
    const ctx = callContext(http);
    const logger = {
      ...ctx.logger,
      warn: (event: string, fields: LogFields) => {
        warnings.push([event, fields]);
      },
    };
    const result = await createCredit(
      { ...ctx, logger },
      input({ allocations: allocationsOf([FIRST, 500], [SECOND, 500]) }),
    );
    expect(result.ok).toBe(false);
    expect(sent).toHaveLength(7);
    expect(warnings).toEqual([
      ['credit_not_undone', { operation: 'credit_note.create', id: CREDIT }],
    ]);
  });

  it('makes no allocation when the credit is refused', async () => {
    const { http, sent } = mockHttp([owing(), NAMED, REFUSAL]);
    const result = await createCredit(callContext(http), input());
    expect(result).toMatchObject({ ok: false, error: { code: 'rejected' } });
    expect(sent).toHaveLength(3);
  });
});
