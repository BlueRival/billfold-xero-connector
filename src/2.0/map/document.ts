// Maps invoices, bills, credit notes, vendor credits, purchase orders and quotes from Xero.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices
// - https://developer.xero.com/documentation/api/accounting/creditnotes
// - https://developer.xero.com/documentation/api/accounting/purchaseorders
// - https://developer.xero.com/documentation/api/accounting/quotes
// - https://developer.xero.com/documentation/api/accounting/types (invoice status codes, invoice
//   types, line amount types)
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: LineItem.Description (a line may
//   hold only a description, with no quantity or unit amount)
// Invoices and bills share the Invoices endpoint (ACCREC and ACCPAY), credit notes and vendor
// credits the CreditNotes endpoint (ACCRECCREDIT and ACCPAYCREDIT); credit notes have "identical"
// statuses and line amounts to invoices. A deleted document has no unified equivalent. Xero gives no memo
// and no created date. A void document has nothing due and no credit left to use, so its balance is 0:
// Xero gave a voided invoice AmountDue 0 in a list and its total when read by id (live run,
// billfold#132).

import { CurrencyCode } from '@billfold/server';
import type { DocumentStatus, TaxMode } from '@billfold/server';
import { z } from 'zod';
import {
  LEFT_OUT,
  dateOf,
  decimal,
  moneyIn,
  present,
  rateOf,
  timesOf,
} from './common';
import type { Mapped, Money } from './common';
import { Tracking, namesOnly, trackingFrom } from './tracking';
import type { OptionOf } from './tracking';

const Text = z.string().nullish();

const Line = z.object({
  LineItemID: Text,
  Description: Text,
  Quantity: z.number().optional(),
  UnitAmount: z.number().optional(),
  DiscountRate: z.number().nullish(),
  // Absent on a line that holds only a description (LineItem.Description in the OpenAPI spec).
  LineAmount: z.number().default(0),
  AccountID: Text,
  TaxType: Text,
  TaxAmount: z.number().optional(),
  Item: z.object({ ItemID: z.string() }).optional(),
  // A line of a purchase order names its item here.
  ItemID: Text,
  // A line of a quote names its account and its item by these only.
  AccountCode: Text,
  ItemCode: Text,
  Tracking: z.array(Tracking).readonly().optional(),
});
type Line = z.infer<typeof Line>;

const Allocation = z.object({
  Amount: z.number(),
  Date: Text,
  Invoice: z.object({ InvoiceID: z.string() }).optional(),
  IsDeleted: z.boolean().optional(),
});
type Allocation = z.infer<typeof Allocation>;

/** What every document of Xero has, apart from the Type that a quote lacks. */
export const Untyped = {
  Status: z.string(),
  Contact: z.object({ ContactID: z.string() }),
  Date: z.string(),
  LineAmountTypes: z.string(),
  LineItems: z.array(Line).readonly().optional(),
  SubTotal: z.number(),
  TotalTax: z.number(),
  Total: z.number(),
  CurrencyCode: z.string(),
  CurrencyRate: z.number().optional(),
  Reference: Text,
  UpdatedDateUTC: z.string().optional(),
};
export const Common = { ...Untyped, Type: z.string() };

/** What every document of Xero has, with its id, number, balance and dates under one name each. */
export interface Source extends z.infer<z.ZodObject<typeof Common>> {
  readonly id: string;
  readonly number?: string | null | undefined;
  /** Never set for a purchase order or a quote. */
  readonly balance?: number;
  readonly dueDate?: string | null | undefined;
  readonly expiryDate?: string | null | undefined;
  readonly expectedDate?: string | null | undefined;
  /** Set for a bank transaction only. */
  readonly banked?: { readonly accountId: string; readonly direction: string };
  /** Set for a credit, never for an invoice or a bill. */
  readonly allocations?: readonly Allocation[];
}

export const Invoice = z
  .object({
    ...Common,
    InvoiceID: z.string(),
    InvoiceNumber: Text,
    DueDate: Text,
    AmountDue: z.number(),
  })
  .transform(
    ({ InvoiceID, InvoiceNumber, DueDate, AmountDue, ...rest }): Source => ({
      ...rest,
      id: InvoiceID,
      number: InvoiceNumber,
      dueDate: DueDate,
      balance: AmountDue,
    }),
  );

export const Credit = z
  .object({
    ...Common,
    CreditNoteID: z.string(),
    CreditNoteNumber: Text,
    RemainingCredit: z.number(),
    Allocations: z.array(Allocation).readonly().optional(),
  })
  .transform(
    ({
      CreditNoteID,
      CreditNoteNumber,
      RemainingCredit,
      Allocations,
      ...rest
    }): Source => ({
      ...rest,
      id: CreditNoteID,
      number: CreditNoteNumber,
      balance: RemainingCredit,
      allocations: Allocations ?? [],
    }),
  );

export const PurchaseOrder = z
  .object({
    ...Common,
    PurchaseOrderID: z.string(),
    PurchaseOrderNumber: Text,
    DeliveryDate: Text,
  })
  .transform(
    ({
      PurchaseOrderID,
      PurchaseOrderNumber,
      DeliveryDate,
      ...rest
    }): Source => ({
      ...rest,
      id: PurchaseOrderID,
      number: PurchaseOrderNumber,
      expectedDate: DeliveryDate,
    }),
  );

// A DELETED document has no unified equivalent.
const STATUSES: Readonly<Record<string, DocumentStatus>> = {
  DRAFT: 'draft',
  SUBMITTED: 'awaiting_approval',
  AUTHORISED: 'open',
  PAID: 'closed',
  VOIDED: 'void',
};

const TAX_MODES: Readonly<Record<string, TaxMode>> = {
  Exclusive: 'exclusive',
  Inclusive: 'inclusive',
  NoTax: 'none',
};

/** How a document of one kind is mapped. */
export interface Kind<R> {
  /** The Type that marks the kind, for example ACCREC. */
  readonly type: string;
  readonly schema: z.ZodType<R>;
  /** What each Status means, where the kind has statuses of its own. */
  readonly statuses?: Readonly<Record<string, string>>;
}

interface Mapping {
  readonly money: Money;
  /** Undefined when every tracking of the answer names its option id. */
  readonly optionOf: OptionOf | undefined;
}

function lineFrom(line: Line, { money, optionOf }: Mapping): object {
  return present({
    id: line.LineItemID,
    description: line.Description,
    itemId: line.Item?.ItemID ?? line.ItemID,
    accountId: line.AccountID,
    quantity: decimal(line.Quantity),
    unitPrice: decimal(line.UnitAmount),
    discountPercent: decimal(line.DiscountRate ?? undefined),
    amount: money(line.LineAmount),
    taxRateId: line.TaxType,
    taxAmount: money(line.TaxAmount),
    tracking: trackingFrom(line.Tracking, optionOf),
  });
}

/** The allocations of a credit that are not deleted. */
const allocationsFrom = (
  allocations: readonly Allocation[] | undefined,
  money: Money,
): readonly object[] | undefined =>
  allocations
    ?.filter(({ IsDeleted }) => IsDeleted !== true)
    .map(allocation =>
      present({
        documentId: allocation.Invoice?.InvoiceID,
        amount: money(allocation.Amount),
        date: dateOf(allocation.Date),
      }),
    );

/** The date, under the name it has in the kind, and what only a bank transaction has. */
const datedFrom = ({ banked, Date: date }: Source): object =>
  banked === undefined
    ? { issueDate: dateOf(date) }
    : { ...banked, date: dateOf(date) };

function fieldsOf(source: Source, mapping: Mapping): object {
  const { money } = mapping;
  return {
    id: source.id,
    ...timesOf(source),
    number: source.number,
    contactId: source.Contact.ContactID,
    ...datedFrom(source),
    dueDate: dateOf(source.dueDate),
    expiryDate: dateOf(source.expiryDate),
    expectedDate: dateOf(source.expectedDate),
    currency: source.CurrencyCode,
    exchangeRate: rateOf(source.CurrencyRate),
    taxMode: TAX_MODES[source.LineAmountTypes],
    reference: source.Reference,
    lines: (source.LineItems ?? []).map(line => lineFrom(line, mapping)),
    subtotal: money(source.SubTotal),
    taxTotal: money(source.TotalTax),
    total: money(source.Total),
    balance: money(source.balance),
    allocations: allocationsFrom(source.allocations, money),
  };
}

/** The unified document, left out when it is deleted or of another kind. */
export function documentFrom<R>(
  source: Source,
  { type, schema, statuses = STATUSES }: Kind<R>,
  optionOf: OptionOf | undefined,
): Mapped<R> {
  const status = statuses[source.Status];
  if (status === undefined || source.Type !== type) {
    return LEFT_OUT;
  }
  const currency = CurrencyCode.safeParse(source.CurrencyCode);
  if (!currency.success) {
    return undefined;
  }
  const money = moneyIn(currency.data);
  const balance =
    status === 'void' && source.balance !== undefined ? { balance: 0 } : {};
  return schema.safeParse(
    present({ ...fieldsOf(source, { money, optionOf }), ...balance, status }),
  ).data;
}

/** Whether a line of a document names a tracking option only by its name. */
export const needsOptions = (sources: readonly Source[]): boolean =>
  sources.some(({ LineItems }) =>
    namesOnly((LineItems ?? []).map(({ Tracking: tracking }) => tracking)),
  );
