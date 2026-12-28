// The adapter for version 2.0 of the Accounting API.
// Limits written from https://developer.xero.com/documentation/guides/oauth2/limits: per tenant
// "Concurrent Limit: 5 calls in progress at one time", "Minute Limit: 60 calls per minute" and
// "Daily Limit: 1,000 calls per day for free plans, 5,000 calls per day for paid plans"; per app
// "App Minute Limit: 10,000 calls per minute". The daily quota given is the lower one.

import { AdapterId } from '@billfold/server/connector';
import type { Adapter } from '@billfold/server/connector';
import { accounts } from './account';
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

const MINUTE_MS = 60_000;

// The trial balance and the profit and loss are read on either basis.
const BOTH_BASES = { basis: ['accrual', 'cash'] } as const;

// The types that webhooks.ts reads webhooks for.
const TOLD = { webhooks: true } as const;

const CAPABILITIES: Adapter['capabilities'] = {
  // A contact is a customer, a supplier or both at once.
  contactRoles: 'combined',
  currencies: 'any',
  objects: {
    account: ACCOUNT,
    contact: { ...CONTACT, ...TOLD },
    item: ITEM,
    tracking_category: TRACKING_CATEGORY,
    tracking_option: TRACKING_OPTION,
    tax_rate: TAX_RATE,
    invoice: { ...INVOICE, ...TOLD },
    bill: { ...BILL, ...TOLD },
    credit_note: { ...CREDIT_NOTE, ...TOLD },
    vendor_credit: { ...VENDOR_CREDIT, ...TOLD },
    payment: { ...PAYMENT, ...TOLD },
    bill_payment: { ...BILL_PAYMENT, ...TOLD },
    refund: { ...REFUND, ...TOLD },
    vendor_refund: { ...VENDOR_REFUND, ...TOLD },
    journal_entry: JOURNAL_ENTRY,
    estimate: ESTIMATE,
    purchase_order: PURCHASE_ORDER,
    bank_transaction: BANK_TRANSACTION,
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
  account: accounts,
  contact: contacts,
  item: items,
  tracking_category: categories,
  tracking_option: options,
  tax_rate: taxRates,
  invoice: invoices,
  bill: bills,
  credit_note: creditNotes,
  vendor_credit: vendorCredits,
  payment: payments,
  bill_payment: billPayments,
  refund: refunds,
  vendor_refund: vendorRefunds,
  journal_entry: journalEntries,
  estimate: estimates,
  purchase_order: purchaseOrders,
  bank_transaction: bankTransactions,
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
