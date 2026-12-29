// What one organisation lets this connection read.
// Written from https://developer.xero.com/documentation/guides/oauth2/scopes: accounting.settings
// covers accounts, items, tax rates and tracking categories, accounting.contacts covers contacts,
// accounting.invoices covers invoices, credit notes, quotes and purchase orders, so bills and vendor
// credits too,
// accounting.payments covers payments, accounting.manualjournals covers manual journals,
// accounting.banktransactions covers bank transactions and transfers, accounting.attachments covers the files of
// every type, and accounting.reports.trialbalance and accounting.reports.profitandloss cover those
// two reports. A document may also read tracking categories, and a manual journal or a report the Organisation and
// the accounts, which accounting.settings covers. The trial balance, the profit and loss and the
// balance sheet each read both reports. Core computes an aged report from documents, payments and contacts.
// A user may grant fewer scopes than were asked for, so a type whose scope was not granted is left
// out of the capabilities, and so is a report. A type whose own scope was granted only with
// `.read` keeps its reads. The first area of each type is its own; the others are read only.

import { capabilitiesOf, ok } from '@billfold/server/connector';
import type {
  AttachmentOperation,
  Capabilities,
  Operation,
} from '@billfold/server';
import type {
  Adapter,
  CallContext,
  Inspection,
  Result,
} from '@billfold/server/connector';
import { canRead, canWrite } from '../scopes';

const AREAS: Readonly<Record<string, readonly string[]>> = {
  account: ['accounting.settings'],
  item: ['accounting.settings'],
  tax_rate: ['accounting.settings'],
  tracking_category: ['accounting.settings'],
  tracking_option: ['accounting.settings'],
  contact: ['accounting.contacts'],
  invoice: ['accounting.invoices', 'accounting.settings'],
  bill: ['accounting.invoices', 'accounting.settings'],
  credit_note: ['accounting.invoices', 'accounting.settings'],
  vendor_credit: ['accounting.invoices', 'accounting.settings'],
  estimate: ['accounting.invoices', 'accounting.settings'],
  purchase_order: ['accounting.invoices', 'accounting.settings'],
  payment: ['accounting.payments'],
  bill_payment: ['accounting.payments'],
  // A new refund reads what it pays back, a credit note for example.
  refund: ['accounting.payments', 'accounting.invoices'],
  vendor_refund: ['accounting.payments', 'accounting.invoices'],
  journal_entry: ['accounting.manualjournals', 'accounting.settings'],
  bank_transaction: ['accounting.banktransactions', 'accounting.settings'],
  transfer: ['accounting.banktransactions', 'accounting.settings'],
  // The trial balance also reads the profit and loss of earlier years (reports.ts).
  trial_balance: [
    'accounting.reports.trialbalance',
    'accounting.reports.profitandloss',
    'accounting.settings',
  ],
  // The profit and loss reads the trial balance to split its currency gains (currency-gains.ts).
  profit_and_loss: [
    'accounting.reports.trialbalance',
    'accounting.reports.profitandloss',
    'accounting.settings',
  ],
  // The balance sheet is read from the trial balance of the day (reports.ts).
  balance_sheet: [
    'accounting.reports.trialbalance',
    'accounting.reports.profitandloss',
    'accounting.settings',
  ],
  // Core computes the aged reports from the documents, payments and contacts.
  aged_receivables: [
    'accounting.invoices',
    'accounting.payments',
    'accounting.contacts',
    'accounting.settings',
  ],
  aged_payables: [
    'accounting.invoices',
    'accounting.payments',
    'accounting.contacts',
    'accounting.settings',
  ],
};

/** The entries whose areas the granted scopes let it read. */
const readable = <T>(
  entries: Readonly<Record<string, T>>,
  scopes: readonly string[] | undefined,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(entries).filter(([name]) =>
      (AREAS[name] ?? []).every(area => canRead(scopes, area)),
    ),
  );

const READ_ONLY: readonly Operation[] = ['list', 'get', 'list_deleted'];

/** The types, each with only its reads where the scope of its own area was granted read only. */
const writable = (
  objects: Capabilities['objects'],
  scopes: readonly string[] | undefined,
): Capabilities['objects'] =>
  Object.fromEntries(
    Object.entries(objects).map(([name, can]) => {
      const area = AREAS[name]?.[0];
      return area === undefined || canWrite(scopes, area)
        ? [name, can]
        : [
            name,
            {
              ...can,
              operations: can.operations.filter(one => READ_ONLY.includes(one)),
            },
          ];
    }),
  );

const FILES = 'accounting.attachments';
const FILE_READS: readonly AttachmentOperation[] = ['list', 'download'];

/** The types without their files where that scope was not granted, or with only the reads of them. */
const withFiles = (
  objects: Capabilities['objects'],
  scopes: readonly string[] | undefined,
): Capabilities['objects'] =>
  canWrite(scopes, FILES)
    ? objects
    : Object.fromEntries(
        Object.entries(objects).map(([name, { attachments, ...can }]) => [
          name,
          attachments === undefined || !canRead(scopes, FILES)
            ? can
            : {
                ...can,
                attachments: {
                  ...attachments,
                  operations: attachments.operations.filter(one =>
                    FILE_READS.includes(one),
                  ),
                },
              },
        ]),
      );

/** The capabilities less what the granted scopes do not allow: types, reports and writes. */
export function granted(
  capabilities: Capabilities,
  scopes: readonly string[] | undefined,
): Capabilities {
  return {
    ...capabilities,
    objects: withFiles(
      writable(readable(capabilities.objects, scopes), scopes),
      scopes,
    ),
    reports: readable(capabilities.reports, scopes),
  };
}

/** One version serves every organisation; what it can read depends on the granted scopes. */
export async function inspect(
  adapter: Adapter,
  { credentials }: CallContext,
): Promise<Result<Inspection>> {
  return await Promise.resolve(
    ok({
      adapterId: adapter.id,
      capabilities: granted(capabilitiesOf(adapter), credentials.scopes),
    }),
  );
}
