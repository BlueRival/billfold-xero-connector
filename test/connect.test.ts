// The connector and core together, as a host uses them: a sign-in, then a read and a write
// through the handle. Everything else about the connector is tested on its own.

import { connect, finishSignIn, startSignIn } from '@billfold/server';
import { FakeClock, mockFetch } from '@billfold/server/testkit';
import type { Answer, SentRequest } from '@billfold/server/testkit';
import { expect, it } from 'vitest';
import { xero } from '../src';
import { SETTINGS, START } from './mock';

const TENANT = '0e8a5d40-2c3d-4b7a-9f1e-6a2b3c4d5e6f';
const API = 'https://api.xero.com/api.xro/2.0';

// Each answer has the form of the sample on Xero's page for it, with invented values.
const ANSWERS: Readonly<Record<string, Answer>> = {
  'POST https://identity.xero.com/connect/token': {
    body: {
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_in: 1800,
      token_type: 'Bearer',
    },
  },
  'GET https://api.xero.com/connections': {
    body: [
      {
        tenantId: TENANT,
        tenantType: 'ORGANISATION',
        tenantName: 'Northwind Bakery',
      },
    ],
  },
  [`GET ${API}/Organisation`]: {
    body: {
      Organisations: [
        {
          Name: 'Northwind Bakery',
          BaseCurrency: 'NZD',
          FinancialYearEndDay: 31,
          FinancialYearEndMonth: 3,
        },
      ],
    },
  },
  [`GET ${API}/Accounts`]: {
    body: {
      Accounts: [
        {
          AccountID: 'a1000000-0000-4000-8000-000000000002',
          Code: '200',
          Name: 'Sales',
          Status: 'ACTIVE',
          Type: 'REVENUE',
          Class: 'REVENUE',
          UpdatedDateUTC: '/Date(1767312000000+0000)/',
        },
      ],
    },
  },
  [`PUT ${API}/Contacts`]: {
    body: {
      Contacts: [
        {
          ContactID: 'c1000000-0000-4000-8000-000000000001',
          ContactStatus: 'ACTIVE',
          Name: 'Juniper Tile Works',
          IsCustomer: false,
          IsSupplier: false,
          UpdatedDateUTC: '/Date(1767312000000+0000)/',
        },
      ],
    },
  },
};

const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const INVOICE = 'd1000000-0000-4000-8000-000000000001';
const at = (iso: string): string => `/Date(${String(Date.parse(iso))}+0000)/`;
// An invoice of 100 on 1 October, on which 40 of an overpayment of 50 was used on 20 October.
const OWED: Readonly<Record<string, Answer>> = {
  [`GET ${API}/Contacts`]: {
    body: {
      Contacts: [
        {
          ContactID: CONTACT,
          ContactStatus: 'ACTIVE',
          Name: 'Juniper Tile Works',
        },
      ],
    },
  },
  [`GET ${API}/Invoices`]: {
    body: {
      Invoices: [
        {
          InvoiceID: INVOICE,
          Type: 'ACCREC',
          Status: 'AUTHORISED',
          Contact: { ContactID: CONTACT },
          Date: at('2025-10-01'),
          DueDate: at('2025-10-10'),
          LineAmountTypes: 'NoTax',
          LineItems: [],
          SubTotal: 100,
          TotalTax: 0,
          Total: 100,
          AmountDue: 60,
          CurrencyCode: 'NZD',
        },
      ],
    },
  },
  [`GET ${API}/CreditNotes`]: { body: { CreditNotes: [] } },
  [`GET ${API}/Payments`]: { body: { Payments: [] } },
  [`GET ${API}/Prepayments`]: { body: { Prepayments: [] } },
  [`GET ${API}/Overpayments`]: {
    body: {
      Overpayments: [
        {
          OverpaymentID: '0e000000-0000-4000-8000-000000000001',
          Type: 'RECEIVE-OVERPAYMENT',
          Status: 'AUTHORISED',
          Contact: { ContactID: CONTACT },
          Date: at('2025-10-05'),
          Total: 50,
          RemainingCredit: 10,
          CurrencyCode: 'NZD',
          Allocations: [
            {
              Amount: 40,
              Date: at('2025-10-20'),
              Invoice: { InvoiceID: INVOICE },
            },
          ],
        },
      ],
    },
  },
};

const answer = ({ method, url }: SentRequest): Answer =>
  ({ ...ANSWERS, ...OWED })[`${method} ${url.split('?')[0] ?? ''}`] ?? {
    status: 404,
  };

it('signs in, then reads and writes through the handle', async () => {
  const { fetch, sent } = mockFetch(answer);
  const shared = {
    connector: xero,
    options: SETTINGS,
    clock: new FakeClock(START),
    fetch,
  };
  const started = await startSignIn({
    ...shared,
    access: 'read_write',
    redirectUri: 'https://app.test/callback',
    state: 'state-1',
  });
  if (!started.ok) {
    throw new Error(started.error.code);
  }
  const finished = await finishSignIn({
    ...shared,
    session: started.value.session,
    callbackParams: { code: 'code-1', state: 'state-1' },
  });
  if (!finished.ok) {
    throw new Error(finished.error.code);
  }
  const { credentials } = finished.value;
  const books = await connect({
    ...shared,
    credentials,
    companyId: TENANT,
    updateCredentials: async refresh => await refresh(credentials),
  });
  if (!books.ok) {
    throw new Error(books.error.code);
  }

  const accounts = await books.value.accounts.list();
  expect(accounts.ok && accounts.value.items.map(({ name }) => name)).toEqual([
    'Sales',
  ]);

  const aged = await Promise.all(
    ['2025-10-04', '2025-10-20'].map(
      async asOf => await books.value.reports.agedReceivables({ asOf }),
    ),
  );
  expect(aged.map(one => one.ok && one.value.totals)).toEqual([
    [10_000, 0, 0, 0, 0],
    [0, 5000, 0, 0, 0],
  ]);

  const contact = await books.value.contacts.create({
    name: 'Juniper Tile Works',
    isCustomer: false,
    isVendor: false,
    addresses: [],
  });
  expect(contact.ok && contact.value.name).toBe('Juniper Tile Works');
  expect(sent.at(-1)?.headers).toMatchObject({
    authorization: 'Bearer access-1',
    'xero-tenant-id': TENANT,
  });
});
