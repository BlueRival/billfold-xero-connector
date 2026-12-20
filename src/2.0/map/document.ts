// Maps invoices, bills, credit notes and vendor credits from Xero.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices
// - https://developer.xero.com/documentation/api/accounting/creditnotes
// - https://developer.xero.com/documentation/api/accounting/types (invoice status codes, invoice
//   types, line amount types)
// Invoices and bills share the Invoices endpoint (ACCREC and ACCPAY), credit notes and vendor
// credits the CreditNotes endpoint (ACCRECCREDIT and ACCPAYCREDIT); credit notes have "identical"
// statuses and line amounts to invoices. A deleted document has no unified equivalent. Xero gives no memo
// and no created date.

import { CurrencyCode } from 'billfold';
import type { DocumentStatus, TaxMode } from 'billfold';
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

const Text = z.string().nullish();

const Tracking = z.object({
  TrackingCategoryID: z.string(),
  TrackingOptionID: z.string().optional(),
  Option: z.string().optional(),
});
/** A line's tracking, which a list gives with the option's name and no option id. */
export type Tracking = z.infer<typeof Tracking>;

const Line = z.object({
  LineItemID: Text,
  Description: Text,
  Quantity: z.number().optional(),
  UnitAmount: z.number().optional(),
  DiscountRate: z.number().nullish(),
  LineAmount: z.number(),
  AccountID: Text,
  TaxType: Text,
  TaxAmount: z.number().optional(),
  Item: z.object({ ItemID: z.string() }).optional(),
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

const Common = {
  Type: z.string(),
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

/** What every document of Xero has, with its id, number and balance under one name each. */
export interface Source extends z.infer<z.ZodObject<typeof Common>> {
  readonly id: string;
  readonly number?: string | null | undefined;
  readonly balance: number;
  readonly dueDate?: string | null | undefined;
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

/** The id of a tracking option, from its category and the name a list gives it. */
export type OptionOf = (tracking: Tracking) => string | undefined;

/** How a document of one kind is mapped. */
export interface Kind<R> {
  /** The Type that marks the kind, for example ACCREC. */
  readonly type: string;
  readonly schema: z.ZodType<R>;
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
    itemId: line.Item?.ItemID,
    accountId: line.AccountID,
    quantity: decimal(line.Quantity),
    unitPrice: decimal(line.UnitAmount),
    discountPercent: decimal(line.DiscountRate ?? undefined),
    amount: money(line.LineAmount),
    taxRateId: line.TaxType,
    taxAmount: money(line.TaxAmount),
    tracking: (line.Tracking ?? []).map(tracking => ({
      categoryId: tracking.TrackingCategoryID,
      optionId: tracking.TrackingOptionID ?? optionOf?.(tracking),
    })),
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

function fieldsOf(source: Source, mapping: Mapping): object {
  const { money } = mapping;
  return {
    id: source.id,
    ...timesOf(source),
    number: source.number,
    contactId: source.Contact.ContactID,
    issueDate: dateOf(source.Date),
    dueDate: dateOf(source.dueDate),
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
  { type, schema }: Kind<R>,
  optionOf: OptionOf | undefined,
): Mapped<R> {
  const status = STATUSES[source.Status];
  if (status === undefined || source.Type !== type) {
    return LEFT_OUT;
  }
  const currency = CurrencyCode.safeParse(source.CurrencyCode);
  if (!currency.success) {
    return undefined;
  }
  const money = moneyIn(currency.data);
  return schema.safeParse(
    present({ ...fieldsOf(source, { money, optionOf }), status }),
  ).data;
}

/** Whether a line of a document names a tracking option only by its name. */
export const needsOptions = (sources: readonly Source[]): boolean =>
  sources.some(({ LineItems }) =>
    (LineItems ?? []).some(({ Tracking: tracking }) =>
      (tracking ?? []).some(
        ({ TrackingOptionID }) => TrackingOptionID === undefined,
      ),
    ),
  );
