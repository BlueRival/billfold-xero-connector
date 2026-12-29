// What this adapter can do with each type of record, in the unified model's terms.
// The reasons for each field are in the header of its handler.

import type { FieldCapability, ObjectType } from '@billfold/server';
import { ACCOUNT_TYPES } from './map/account-body';

const READ = {
  read: true,
  create: 'unsupported',
  update: 'unsupported',
} as const;

const UNREAD = { ...READ, read: false } as const;

/** Fields that are read and never written, apart from those that are never filled. */
function readOnly(
  read: readonly string[],
  unread: readonly string[],
): Readonly<Record<string, FieldCapability>> {
  return Object.fromEntries([
    ...read.map((name): [string, FieldCapability] => [name, READ]),
    ...unread.map((name): [string, FieldCapability] => [name, UNREAD]),
  ]);
}

// Xero keeps a key for 6 minutes from the first call. A create that is sent again has to arrive
// within them after its own reads and waits, so a minute is left for those.
const KEYED = { createKeySeconds: 300 } as const;

// Xero records carry no version that a write can be checked against.
const READS = {
  createModes: [],
  modifiedSince: 'reliable',
  optimisticConcurrency: false,
} as const;

// Tax rates and tracking carry no times, so a list cannot ask for what changed since a time.
const UNTIMED = { ...READS, modifiedSince: 'none' } as const;

const WRITE = { read: true, create: 'optional', update: 'optional' } as const;
const CREATE = { ...WRITE, update: 'unsupported' } as const;
const CREATE_REQUIRED = { ...CREATE, create: 'required' } as const;
const REQUIRED = { ...WRITE, create: 'required' } as const;
const upTo = (maxLength: number) => ({ ...WRITE, maxLength }) as const;

// The account types that are written, and the currency, which Xero drops from any of them, are in
// `account.ts` and `map/account-body.ts`.
export const ACCOUNT = {
  ...READS,
  ...KEYED,
  fields: {
    ...readOnly(
      ['id', 'createdAt', 'updatedAt', 'currency'],
      ['version', 'parentId'],
    ),
    status: { ...WRITE, create: 'unsupported' },
    code: { ...REQUIRED, maxLength: 10 },
    name: { ...REQUIRED, maxLength: 150 },
    description: upTo(4000),
    type: { ...REQUIRED, values: ACCOUNT_TYPES },
    taxRateId: WRITE,
  },
} as const;

// Contacts are created and changed (`contact.ts` and `map/contact-body.ts` say why each field is
// written as it is). Xero sets the roles from the documents a contact is on, so a new contact has
// neither role and a role is never changed. The website is read only.
const NO_ROLE = {
  read: true,
  create: 'required',
  update: 'unsupported',
  values: ['false'],
} as const;
const ADDRESS_WRITES = {
  'addresses.kind': {
    read: true,
    create: 'required',
    update: 'optional',
    values: ['billing', 'other'],
  },
  'addresses.line1': upTo(500),
  'addresses.line2': upTo(500),
  'addresses.line3': upTo(500),
  'addresses.city': upTo(255),
  'addresses.region': upTo(255),
  'addresses.postalCode': upTo(50),
  'addresses.country': upTo(50),
} as const;

export const CONTACT = {
  ...READS,
  ...KEYED,
  fields: {
    ...readOnly(
      ['id', 'updatedAt', 'website'],
      ['version', 'createdAt', 'companyName', 'addresses.countryCode'],
    ),
    // An archived contact cannot be changed: "Archived contacts cannot currently be edited via
    // the API" (sandbox call, 2026-12-20). So a contact is archived, never brought back.
    status: {
      read: true,
      create: 'unsupported',
      update: 'optional',
      values: ['archived'],
    },
    name: {
      read: true,
      create: 'required',
      update: 'optional',
      maxLength: 255,
    },
    isCustomer: NO_ROLE,
    isVendor: NO_ROLE,
    firstName: upTo(255),
    lastName: upTo(255),
    email: upTo(255),
    phone: upTo(50),
    taxNumber: upTo(50),
    currency: WRITE,
    accountNumber: upTo(50),
    addresses: WRITE,
    ...ADDRESS_WRITES,
  },
} as const;

const SIDE = { unitPrice: WRITE, accountId: WRITE, taxRateId: WRITE } as const;
const sideOf = (name: string): Readonly<Record<string, FieldCapability>> =>
  Object.fromEntries(
    Object.entries(SIDE).map(([field, can]) => [`${name}.${field}`, can]),
  );

// An item has no status in Xero. A tracked one needs an inventory account, which the unified item
// does not have, and Xero does not tell a service from another item, so neither type is written.
export const ITEM = {
  ...READS,
  ...KEYED,
  fields: {
    ...readOnly(
      // The description of the sale is the item's own.
      ['id', 'updatedAt', 'status', 'quantityOnHand', 'sales.description'],
      ['version', 'createdAt'],
    ),
    name: { ...REQUIRED, maxLength: 50 },
    code: { ...REQUIRED, maxLength: 30 },
    description: upTo(4000),
    type: { ...CREATE_REQUIRED, values: ['non_inventory'] },
    sales: WRITE,
    ...sideOf('sales'),
    purchase: WRITE,
    ...sideOf('purchase'),
    'purchase.description': upTo(4000),
  },
} as const;

const UNTIMED_RECORD = ['version', 'createdAt', 'updatedAt'];

// An archived tax rate never comes back (`tax-writes.ts`).
export const TAX_RATE = {
  ...UNTIMED,
  ...KEYED,
  fields: {
    ...readOnly(['id', 'code', 'appliesTo'], UNTIMED_RECORD),
    status: { ...WRITE, create: 'unsupported', values: ['archived'] },
    name: REQUIRED,
    ratePercent: REQUIRED,
    reportedLikeId: { ...REQUIRED, read: false },
  },
} as const;

const ARCHIVE = { ...WRITE, create: 'unsupported' } as const;
const NAME = { ...REQUIRED, maxLength: 100 } as const;

export const TRACKING_CATEGORY = {
  ...UNTIMED,
  ...KEYED,
  fields: {
    ...readOnly(['id'], UNTIMED_RECORD),
    status: ARCHIVE,
    name: NAME,
    kind: { ...CREATE_REQUIRED, values: ['custom'] },
  },
} as const;

export const TRACKING_OPTION = {
  ...UNTIMED,
  ...KEYED,
  fields: {
    ...readOnly(['id'], [...UNTIMED_RECORD, 'parentId']),
    status: ARCHIVE,
    name: NAME,
    categoryId: CREATE_REQUIRED,
  },
} as const;

const LINE = [
  'id',
  'description',
  'itemId',
  'accountId',
  'quantity',
  'unitPrice',
  'discountPercent',
  'amount',
  'taxRateId',
  'taxAmount',
  'tracking',
  'tracking.categoryId',
  'tracking.optionId',
];

const DOCUMENT = [
  'id',
  'updatedAt',
  'status',
  'number',
  'contactId',
  'issueDate',
  'currency',
  'exchangeRate',
  'taxMode',
  'reference',
  'subtotal',
  'taxTotal',
  'total',
  'balance',
  'lines',
  ...LINE.map(name => `lines.${name}`),
];

const UNREAD_DOCUMENT = ['version', 'createdAt', 'memo'];

const ALLOCATION = [
  'allocations',
  'allocations.documentId',
  'allocations.amount',
  'allocations.date',
];

const LINE_WRITES = {
  lines: REQUIRED,
  'lines.description': upTo(4000),
  'lines.itemId': WRITE,
  'lines.accountId': WRITE,
  'lines.quantity': WRITE,
  'lines.unitPrice': WRITE,
  'lines.discountPercent': WRITE,
  'lines.amount': REQUIRED,
  'lines.taxRateId': WRITE,
  'lines.taxAmount': WRITE,
  'lines.tracking': WRITE,
  'lines.tracking.categoryId': REQUIRED,
  'lines.tracking.optionId': REQUIRED,
} as const;

// Documents are created, changed, voided and deleted (`document.ts` and `map/document-body.ts`
// say how). A posted invoice or bill needs a due date (sandbox, 2026-12-20: "The document DueDate
// field must be specified"). A case can name only a field of the record, never `post`, so every
// new invoice and bill needs one. A discount on a line is written on invoices only (sandbox,
// 2026-12-20: a vendor credit with one answers "The document total does not equal the sum of the
// lines", and so does a posted credit note, though a draft keeps it, billfold#130). A credit note
// still reads the discount of a draft. The memo has no element. A new posted credit is used on documents through its own
// endpoint (allocations.ts); Xero sets the date of an allocation, and allocations are not changed.
const DOCUMENT_WRITES = {
  number: upTo(255),
  contactId: REQUIRED,
  issueDate: REQUIRED,
  currency: REQUIRED,
  exchangeRate: WRITE,
  taxMode: REQUIRED,
  reference: upTo(255),
  ...LINE_WRITES,
} as const;
const NO_DISCOUNT = { 'lines.discountPercent': UNREAD } as const;
const DISCOUNT_READ = { 'lines.discountPercent': READ } as const;
const OWED_WRITES = { dueDate: REQUIRED } as const;
const ALLOCATION_WRITES = {
  allocations: CREATE,
  'allocations.documentId': CREATE_REQUIRED,
  'allocations.amount': CREATE_REQUIRED,
} as const;

/** The fields of one kind of document: the extra ones it reads, and how it is written. */
const documentOf = (
  read: readonly string[],
  writes: Readonly<Record<string, FieldCapability>>,
) =>
  ({
    ...READS,
    ...KEYED,
    createModes: ['draft', 'posted'],
    fields: {
      ...readOnly(DOCUMENT, UNREAD_DOCUMENT),
      ...readOnly(read, []),
      ...DOCUMENT_WRITES,
      ...writes,
    },
  }) as const;

export const INVOICE = documentOf([], OWED_WRITES);
export const BILL = documentOf([], { ...OWED_WRITES, ...NO_DISCOUNT });
export const CREDIT_NOTE = documentOf(ALLOCATION, {
  ...ALLOCATION_WRITES,
  ...DISCOUNT_READ,
});
export const VENDOR_CREDIT = documentOf(ALLOCATION, {
  ...ALLOCATION_WRITES,
  ...NO_DISCOUNT,
});

// Neither has a balance. Xero has no void for them, only a delete. Each line needs a quantity, a
// unit price and, once it is posted, a description, and Xero works out the tax of a line by itself,
// whatever amount is sent (demo company, 2026-12-28).
const orderOf = (writes: Readonly<Record<string, FieldCapability>>) =>
  ({
    ...READS,
    ...KEYED,
    createModes: ['draft', 'posted'],
    fields: {
      ...readOnly(
        DOCUMENT.filter(name => name !== 'balance'),
        UNREAD_DOCUMENT,
      ),
      ...DOCUMENT_WRITES,
      'lines.description': { ...REQUIRED, maxLength: 4000 },
      'lines.quantity': REQUIRED,
      'lines.unitPrice': REQUIRED,
      'lines.taxAmount': READ,
      ...writes,
    },
  }) as const;

const STATUS = { ...WRITE, create: 'unsupported' } as const;

// Xero sets the rate of a quote itself and drops one that is sent (demo company, 2026-12-28).
export const ESTIMATE = orderOf({
  status: { ...STATUS, values: ['open', 'accepted', 'declined', 'invoiced'] },
  expiryDate: WRITE,
  exchangeRate: READ,
  reference: upTo(4000),
});
export const PURCHASE_ORDER = orderOf({
  status: { ...STATUS, values: ['open', 'closed'] },
  number: WRITE,
  expectedDate: WRITE,
  reference: WRITE,
  'lines.tracking': { ...WRITE, maxItems: 2 },
});

const PAYMENT_FIELDS = [
  'id',
  'updatedAt',
  'status',
  'contactId',
  'date',
  'currency',
  'exchangeRate',
  'amount',
  'accountId',
  'reference',
  'unallocated',
  'allocations',
  'allocations.documentType',
  'allocations.documentId',
  'allocations.amount',
];

// A payment is created and voided, never changed (payment.ts says why). It pays one invoice or bill
// with its whole amount, from or into an account it must name. Xero takes the contact and the
// currency from the document. A Reference holds 4000 characters (sandbox, 2026-12-20).
const PAYMENT_WRITES = {
  contactId: CREATE_REQUIRED,
  date: CREATE_REQUIRED,
  currency: CREATE_REQUIRED,
  exchangeRate: CREATE,
  amount: CREATE_REQUIRED,
  accountId: CREATE_REQUIRED,
  reference: { ...CREATE, maxLength: 4000 },
  allocations: { ...CREATE_REQUIRED, maxItems: 1 },
  'allocations.documentId': CREATE_REQUIRED,
  'allocations.amount': { ...CREATE_REQUIRED, equals: 'amount' },
} as const;

// Only an overpayment or a prepayment has the day of each use.
const USED_ON = readOnly(['allocations.date'], []);

/** A payment of documents of these kinds, or a refund of them. */
const paidOf = (...documents: readonly ObjectType[]) =>
  ({
    ...READS,
    ...KEYED,
    createModes: ['posted'],
    fields: {
      ...readOnly(PAYMENT_FIELDS, ['version', 'createdAt', 'memo']),
      ...PAYMENT_WRITES,
      'allocations.documentType': { ...CREATE_REQUIRED, values: documents },
    },
  }) as const;

const PAID = paidOf('invoice');
const BILL_PAID = paidOf('bill');
export const PAYMENT = { ...PAID, fields: { ...PAID.fields, ...USED_ON } };
export const BILL_PAYMENT = {
  ...BILL_PAID,
  fields: { ...BILL_PAID.fields, ...USED_ON },
};
// A refund is a payment too (refund.ts), of one credit or of what came in or went out in advance.
export const REFUND = paidOf('credit_note', 'payment');
export const VENDOR_REFUND = paidOf('vendor_credit', 'bill_payment');

// A manual journal names no number and no rate, and its lines no id or contact. It is created,
// changed, voided when posted and deleted when a draft (journal.ts and map/journal-body.ts say how).
// It is in the base currency of the organisation. The Narration is required and holds 3990
// characters, a line Description 3999, and a line at most 2 tracking options (sandbox and manual,
// 2026-12-20).
export const JOURNAL_ENTRY = {
  ...READS,
  ...KEYED,
  createModes: ['draft', 'posted'],
  fields: {
    ...readOnly(
      ['id', 'updatedAt', 'status'],
      [
        'version',
        'createdAt',
        'number',
        'exchangeRate',
        'lines.id',
        'lines.contactId',
      ],
    ),
    date: REQUIRED,
    currency: CREATE_REQUIRED,
    memo: { ...REQUIRED, maxLength: 3990 },
    lines: REQUIRED,
    'lines.accountId': REQUIRED,
    'lines.side': REQUIRED,
    'lines.amount': REQUIRED,
    'lines.description': upTo(3999),
    'lines.taxRateId': WRITE,
    'lines.taxAmount': WRITE,
    'lines.tracking': { ...WRITE, maxItems: 2 },
    'lines.tracking.categoryId': REQUIRED,
    'lines.tracking.optionId': REQUIRED,
  },
} as const;

// Money in or out with no invoice or bill (bank-transaction.ts). It is posted at once, in the
// currency of its account.
export const BANK_TRANSACTION = {
  ...READS,
  ...KEYED,
  createModes: ['posted'],
  fields: {
    ...readOnly(
      DOCUMENT.filter(
        name => !['balance', 'number', 'issueDate'].includes(name),
      ),
      [...UNREAD_DOCUMENT, 'number'],
    ),
    ...LINE_WRITES,
    ...NO_DISCOUNT,
    direction: REQUIRED,
    accountId: REQUIRED,
    contactId: REQUIRED,
    date: REQUIRED,
    currency: CREATE_REQUIRED,
    exchangeRate: WRITE,
    taxMode: REQUIRED,
    reference: upTo(255),
    'lines.description': WRITE,
  },
} as const;

// Money moved between two bank accounts (transfer.ts). It is posted at once, and never changed. Xero gives the rate between
// the two accounts, not the rate to the home currency.
export const TRANSFER = {
  ...READS,
  ...KEYED,
  createModes: ['posted'],
  fields: {
    ...readOnly(
      [
        'id',
        'createdAt',
        'status',
        'received',
        'received.amount',
        'received.currency',
      ],
      ['version', 'updatedAt', 'exchangeRate', 'memo'],
    ),
    fromAccountId: CREATE_REQUIRED,
    toAccountId: CREATE_REQUIRED,
    date: CREATE_REQUIRED,
    amount: CREATE_REQUIRED,
    currency: CREATE_REQUIRED,
    reference: { ...CREATE, maxLength: 4000 },
  },
} as const;
