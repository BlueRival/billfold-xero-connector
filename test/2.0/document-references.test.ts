import {
  DocumentLineWrite,
  InvoiceCreate,
  InvoiceUpdate,
  RemoteId,
} from '@billfold/server';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { invoices } from '../../../../connectors/xero/src/2.0/document';
import { callContext, mockHttp, reply } from '../mock';

// Answers shaped as sandbox calls of 2026-12-20 (billfold#117), with invented values.
const ID = 'd1000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const ACCOUNT = 'a1000000-0000-4000-8000-000000000002';
const CATEGORY = 'e1000000-0000-4000-8000-000000000001';
const OPTION = 'e2000000-0000-4000-8000-000000000001';
const OTHER_OPTION = 'e2000000-0000-4000-8000-000000000002';
const MIDNIGHT = '/Date(1767225600000+0000)/';

const FOUND_CONTACT = reply({ Contacts: [{ ContactID: CONTACT }] });
const FOUND_ACCOUNT = reply({ Accounts: [{ AccountID: ACCOUNT }] });
const FOUND_TAX = reply({ TaxRates: [{ TaxType: 'OUTPUT' }] });
const categoryWith = (option: string) =>
  reply({ TrackingCategories: [{ Options: [{ TrackingOptionID: option }] }] });
const MISSING = reply({}, 404);

const line = (fields: Readonly<Record<string, string>> = {}) =>
  DocumentLineWrite.parse({
    description: 'Hours',
    accountId: ACCOUNT,
    amount: 1000,
    taxRateId: 'OUTPUT',
    tracking: [{ categoryId: CATEGORY, optionId: OPTION }],
    ...fields,
  });

const invoice = (lines = [line()]) =>
  InvoiceCreate.parse({
    contactId: CONTACT,
    issueDate: '2026-01-05',
    dueDate: '2026-02-05',
    currency: 'USD',
    taxMode: 'exclusive',
    lines,
    post: true,
  });

const writer = <T>(method: T | undefined): T => {
  if (method === undefined) {
    throw new Error('The adapter cannot make this write.');
  }
  return method;
};

const create = async (replies: readonly HttpResponse[], input = invoice()) => {
  const { http, sent } = mockHttp(replies);
  const found = await writer(invoices.create?.bind(invoices))(
    callContext(http),
    input,
  );
  const paths = sent.map(
    ({ method, url }) => `${method} ${url.split('/2.0/')[1] ?? ''}`,
  );
  return { found, paths };
};

const refusedAt = (path: string, message: string) => ({
  ok: false,
  error: { code: 'rejected', reason: 'other', issues: [{ path, message }] },
});

describe('checking what a Xero document names before it is written', () => {
  it('refuses a contact that is not there, and sends nothing more', async () => {
    const { found, paths } = await create([MISSING]);
    expect(found).toMatchObject(
      refusedAt('contactId', 'No contact has this id.'),
    );
    expect(paths).toEqual([`GET Contacts/${CONTACT}`]);
  });

  it('refuses an account that is not there, at its line', async () => {
    const { found, paths } = await create([FOUND_CONTACT, MISSING]);
    expect(found).toMatchObject(
      refusedAt('lines.0.accountId', 'No account has this id.'),
    );
    expect(paths).toHaveLength(2);
  });

  it('refuses a tax rate that is not there, read by its code', async () => {
    const { found, paths } = await create([
      FOUND_CONTACT,
      FOUND_ACCOUNT,
      MISSING,
    ]);
    expect(found).toMatchObject(
      refusedAt('lines.0.taxRateId', 'No tax rate has this id.'),
    );
    expect(paths[2]).toBe('GET TaxRates/OUTPUT');
  });

  it('refuses a tracking option that its category does not hold', async () => {
    const { found, paths } = await create([
      FOUND_CONTACT,
      FOUND_ACCOUNT,
      FOUND_TAX,
      categoryWith(OTHER_OPTION),
    ]);
    expect(found).toMatchObject(
      refusedAt(
        'lines.0.tracking.0.optionId',
        'No option of this tracking category has this id.',
      ),
    );
    expect(paths).toHaveLength(4);
  });

  it('refuses a tracking option whose category is not there', async () => {
    const { found } = await create([
      FOUND_CONTACT,
      FOUND_ACCOUNT,
      FOUND_TAX,
      MISSING,
    ]);
    expect(found).toMatchObject(
      refusedAt(
        'lines.0.tracking.0.optionId',
        'No option of this tracking category has this id.',
      ),
    );
  });

  it('reads each record once, however many lines name it', async () => {
    const { paths } = await create(
      [
        FOUND_CONTACT,
        FOUND_ACCOUNT,
        FOUND_TAX,
        categoryWith(OPTION),
        reply({}, 599),
      ],
      invoice([line(), line(), line({ description: 'More' })]),
    );
    expect(paths).toEqual([
      `GET Contacts/${CONTACT}`,
      `GET Accounts/${ACCOUNT}`,
      'GET TaxRates/OUTPUT',
      `GET TrackingCategories/${CATEGORY}`,
      'PUT Invoices',
    ]);
  });

  it('refuses the second line when only it names a missing record', async () => {
    const other = 'a1000000-0000-4000-8000-000000000003';
    const { found } = await create(
      [FOUND_CONTACT, FOUND_ACCOUNT, FOUND_TAX, categoryWith(OPTION), MISSING],
      invoice([line(), line({ accountId: other })]),
    );
    expect(found).toMatchObject(
      refusedAt('lines.1.accountId', 'No account has this id.'),
    );
  });

  it('hands on any other failure of a read, and writes nothing', async () => {
    const { found, paths } = await create([reply({}, 403)]);
    expect(found).toMatchObject({
      ok: false,
      error: { code: 'permission_denied' },
    });
    expect(paths).toHaveLength(1);
  });

  it('checks what a change names, and posts nothing when it is missing', async () => {
    const { http, sent } = mockHttp([
      reply({
        Invoices: [
          {
            Type: 'ACCREC',
            InvoiceID: ID,
            Status: 'DRAFT',
            Contact: { ContactID: CONTACT },
            Date: MIDNIGHT,
            LineAmountTypes: 'Exclusive',
            LineItems: [],
            SubTotal: 0,
            TotalTax: 0,
            Total: 0,
            AmountDue: 0,
            CurrencyCode: 'USD',
            UpdatedDateUTC: MIDNIGHT,
          },
        ],
      }),
      MISSING,
    ]);
    const found = await writer(invoices.update?.bind(invoices))(
      callContext(http),
      RemoteId.parse(ID),
      InvoiceUpdate.parse({ contactId: CONTACT }),
      {},
    );
    expect(found).toMatchObject(
      refusedAt('contactId', 'No contact has this id.'),
    );
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'GET']);
  });
});
