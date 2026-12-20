// What this adapter can do with each type of record, in the unified model's terms.
// Records are read only for now. The reasons for each field are in the header of its handler.

import type { FieldCapability } from 'billfold';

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

// Xero records carry no version that a write can be checked against.
const READS = {
  createModes: [],
  modifiedSince: 'reliable',
  optimisticConcurrency: false,
} as const;

// Tax rates and tracking carry no times, so a list cannot ask for what changed since a time.
const UNTIMED = { ...READS, modifiedSince: 'none' } as const;

export const ACCOUNT = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'createdAt',
      'updatedAt',
      'status',
      'code',
      'name',
      'description',
      'type',
      'currency',
      'taxRateId',
    ],
    ['version', 'parentId'],
  ),
} as const;

const ADDRESS = [
  'kind',
  'line1',
  'line2',
  'line3',
  'city',
  'region',
  'postalCode',
  'country',
];

export const CONTACT = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'updatedAt',
      'status',
      'name',
      'isCustomer',
      'isVendor',
      'firstName',
      'lastName',
      'email',
      'phone',
      'website',
      'taxNumber',
      'currency',
      'accountNumber',
      'addresses',
      ...ADDRESS.map(name => `addresses.${name}`),
    ],
    ['version', 'createdAt', 'companyName', 'addresses.countryCode'],
  ),
} as const;

const SIDE = ['unitPrice', 'accountId', 'taxRateId', 'description'];

export const ITEM = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'updatedAt',
      'status',
      'name',
      'code',
      'description',
      'type',
      'quantityOnHand',
      'sales',
      'purchase',
      ...SIDE.map(name => `sales.${name}`),
      ...SIDE.map(name => `purchase.${name}`),
    ],
    ['version', 'createdAt'],
  ),
} as const;

const UNTIMED_RECORD = ['version', 'createdAt', 'updatedAt'];

export const TAX_RATE = {
  ...UNTIMED,
  fields: readOnly(
    ['id', 'status', 'name', 'code', 'ratePercent', 'appliesTo'],
    UNTIMED_RECORD,
  ),
} as const;

export const TRACKING_CATEGORY = {
  ...UNTIMED,
  fields: readOnly(['id', 'status', 'name', 'kind'], UNTIMED_RECORD),
} as const;

export const TRACKING_OPTION = {
  ...UNTIMED,
  fields: readOnly(
    ['id', 'status', 'categoryId', 'name'],
    [...UNTIMED_RECORD, 'parentId'],
  ),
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

// A discount on a line is given on sales only.
const NO_DISCOUNT = ['lines.discountPercent'];

/** The fields of one kind of document: the extra ones it reads and the ones it leaves unread. */
const documentOf = (read: readonly string[], unread: readonly string[]) => ({
  ...READS,
  fields: {
    ...readOnly(DOCUMENT, UNREAD_DOCUMENT),
    ...readOnly(read, unread),
  },
});

export const INVOICE = documentOf(['dueDate'], []);
export const BILL = documentOf(['dueDate'], NO_DISCOUNT);
export const CREDIT_NOTE = documentOf(ALLOCATION, []);
export const VENDOR_CREDIT = documentOf(ALLOCATION, NO_DISCOUNT);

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

// A payment from a customer and one to a vendor have the same fields.
export const PAYMENT = {
  ...READS,
  fields: readOnly(PAYMENT_FIELDS, ['version', 'createdAt', 'memo']),
};

// A manual journal names no number and no rate, and its lines no id or contact.
export const JOURNAL_ENTRY = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'updatedAt',
      'date',
      'currency',
      'memo',
      'status',
      'lines',
      'lines.accountId',
      'lines.side',
      'lines.amount',
      'lines.description',
      'lines.taxRateId',
      'lines.tracking',
      'lines.tracking.categoryId',
      'lines.tracking.optionId',
    ],
    [
      'version',
      'createdAt',
      'number',
      'exchangeRate',
      'lines.id',
      'lines.contactId',
    ],
  ),
};
