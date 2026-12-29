// The adapter for version 2.0 of the Accounting API.
// Limits written from https://developer.xero.com/documentation/guides/oauth2/limits: per tenant
// "Concurrent Limit: 5 calls in progress at one time", "Minute Limit: 60 calls per minute" and
// "Daily Limit: 1,000 calls per day for free plans, 5,000 calls per day for paid plans"; per app
// "App Minute Limit: 10,000 calls per minute". The daily quota given is the lower one.

import { AdapterId } from '@billfold/server/connector';
import type { Adapter } from '@billfold/server/connector';
import { accounts } from './account';
import { FILES, attachmentsOf } from './attachments';
import { bankTransactions } from './bank-transaction';
import {
  ACCOUNT,
  BANK_TRANSACTION,
  BILL,
  CONTACT,
  CREDIT_NOTE,
  ESTIMATE,
  INVOICE,
  ITEM,
  TAX_RATE,
  TRACKING_CATEGORY,
  TRACKING_OPTION,
  PAYMENT,
  BILL_PAYMENT,
  PURCHASE_ORDER,
  REFUND,
  VENDOR_REFUND,
  JOURNAL_ENTRY,
  VENDOR_CREDIT,
  TRANSFER,
} from './capabilities';
import { classify } from './classify';
import { companyOf } from './company';
import { contacts } from './contact';
import { bills, creditNotes, invoices, vendorCredits } from './document';
import { journalEntries } from './journal';
import { billPayments, payments } from './payment';
import { refunds, vendorRefunds } from './refund';
import { items } from './item';
import { purchaseOrders } from './purchase-order';
import { estimates } from './quote';
import { reports } from './reports';
import { taxRates } from './tax';
import { categories, options } from './tracking';
import { transfers } from './transfer';

const MINUTE_MS = 60_000;

// The trial balance and the profit and loss are read on either basis.
const BOTH_BASES = { basis: ['accrual', 'cash'] } as const;

// The types that webhooks.ts reads webhooks for.
const TOLD = { webhooks: true } as const;

// The types that Xero keeps files for.
const WITH_FILES = { attachments: FILES } as const;

const CAPABILITIES: Adapter['capabilities'] = {
  // A contact is a customer, a supplier or both at once.
  contactRoles: 'combined',
  currencies: 'any',
  objects: {
    account: { ...ACCOUNT, ...WITH_FILES },
    contact: { ...CONTACT, ...TOLD, ...WITH_FILES },
    item: ITEM,
    tracking_category: TRACKING_CATEGORY,
    tracking_option: TRACKING_OPTION,
    tax_rate: TAX_RATE,
    invoice: { ...INVOICE, ...TOLD, ...WITH_FILES },
    bill: { ...BILL, ...TOLD, ...WITH_FILES },
    credit_note: { ...CREDIT_NOTE, ...TOLD, ...WITH_FILES },
    vendor_credit: { ...VENDOR_CREDIT, ...TOLD, ...WITH_FILES },
    payment: { ...PAYMENT, ...TOLD },
    bill_payment: { ...BILL_PAYMENT, ...TOLD },
    refund: { ...REFUND, ...TOLD },
    vendor_refund: { ...VENDOR_REFUND, ...TOLD },
    journal_entry: { ...JOURNAL_ENTRY, ...WITH_FILES },
    estimate: { ...ESTIMATE, ...WITH_FILES },
    purchase_order: { ...PURCHASE_ORDER, ...WITH_FILES },
    bank_transaction: { ...BANK_TRANSACTION, ...WITH_FILES },
    transfer: { ...TRANSFER, ...WITH_FILES },
  },
  reports: {
    trial_balance: BOTH_BASES,
    profit_and_loss: BOTH_BASES,
    balance_sheet: BOTH_BASES,
    // Computed by core: Xero's aged reports are read one contact at a time (reports.ts).
    // The records name every use of a payment and a credit with its day, so past days work too.
    aged_receivables: { basis: ['accrual'], anyDay: true },
    aged_payables: { basis: ['accrual'], anyDay: true },
  },
};

const LIMITS: Adapter['limits'] = [
  { kind: 'rate', scope: 'tenant', limit: 60, windowMs: MINUTE_MS },
  { kind: 'concurrency', scope: 'tenant', limit: 5 },
  { kind: 'daily_quota', scope: 'tenant', limit: 1000 },
  { kind: 'rate', scope: 'app', limit: 10_000, windowMs: MINUTE_MS },
];

const OBJECTS: Adapter['objects'] = {
  account: {
    ...accounts,
    attachments: attachmentsOf('account', 'Accounts'),
  },
  contact: {
    ...contacts,
    attachments: attachmentsOf('contact', 'Contacts'),
  },
  item: items,
  tracking_category: categories,
  tracking_option: options,
  tax_rate: taxRates,
  invoice: {
    ...invoices,
    attachments: attachmentsOf('invoice', 'Invoices'),
  },
  bill: {
    ...bills,
    attachments: attachmentsOf('bill', 'Invoices'),
  },
  credit_note: {
    ...creditNotes,
    attachments: attachmentsOf('credit_note', 'CreditNotes'),
  },
  vendor_credit: {
    ...vendorCredits,
    attachments: attachmentsOf('vendor_credit', 'CreditNotes'),
  },
  payment: payments,
  bill_payment: billPayments,
  refund: refunds,
  vendor_refund: vendorRefunds,
  journal_entry: {
    ...journalEntries,
    attachments: attachmentsOf('journal_entry', 'ManualJournals'),
  },
  estimate: {
    ...estimates,
    attachments: attachmentsOf('estimate', 'Quotes'),
  },
  purchase_order: {
    ...purchaseOrders,
    attachments: attachmentsOf('purchase_order', 'PurchaseOrders'),
  },
  bank_transaction: {
    ...bankTransactions,
    attachments: attachmentsOf('bank_transaction', 'BankTransactions'),
  },
  transfer: {
    ...transfers,
    attachments: attachmentsOf('transfer', 'BankTransfers'),
  },
};

export function adapterOf(): Adapter {
  return {
    id: AdapterId.parse('2.0'),
    capabilities: CAPABILITIES,
    limits: LIMITS,
    classify,
    company: companyOf(),
    objects: OBJECTS,
    reports,
  };
}
