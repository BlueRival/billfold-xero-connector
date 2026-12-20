// Maps invoices, bills, credit notes and vendor credits from Xero.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices
// - https://developer.xero.com/documentation/api/accounting/creditnotes
// - https://developer.xero.com/documentation/api/accounting/types (invoice status codes, invoice
//   types, line amount types)
// - https://developer.xero.com/documentation/best-practices/data-integrity/multicurrency ("The
//   units of CurrencyRate are always [Foreign Currency] PER [Base Currency]")
// Invoices and bills share the Invoices endpoint (ACCREC and ACCPAY), credit notes and vendor
// credits the CreditNotes endpoint (ACCRECCREDIT and ACCPAYCREDIT); credit notes have "identical"
// statuses and line amounts to invoices. A deleted document has no unified equivalent. The unified
// exchange rate is home currency per document currency, the inverse of CurrencyRate. Xero gives no
// memo and no created date.

import { CurrencyCode, toMinorUnits } from 'billfold';
import type { DocumentStatus, TaxMode } from 'billfold';
import { z } from 'zod';
import { instantFrom } from '../dates';
import { LEFT_OUT, decimal, present, timesOf } from './common';
import type { Mapped } from './common';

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

/** A date of the API as a calendar date. */
const dateOf = (text: string | null | undefined): string | undefined =>
  instantFrom(text ?? '')?.slice(0, 10);

/** Home currency per document currency, to ten places at most. */
function rateOf(currencyRate: number | undefined): string | undefined {
  return currencyRate === undefined
    ? undefined
    : (1 / currencyRate).toFixed(10).replace(/\.?0+$/, '');
}

/** An amount in minor units. One that cannot be exact is NaN, which the unified schema refuses. */
type Money = (value: number | undefined) => number | undefined;

const moneyIn =
  (currency: CurrencyCode): Money =>
  value => {
    if (value === undefined) {
      return undefined;
    }
    const minor = toMinorUnits(String(value), currency);
    return minor.ok ? minor.value : Number.NaN;
  };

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
