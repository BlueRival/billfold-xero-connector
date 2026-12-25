// A unified invoice, bill, credit note or vendor credit to the body of a write.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices (PUT and POST Invoices: the
//   elements, "LineAmount = Quantity * Unit Amount * ((100 - DiscountRate)/100)", and the line
//   items sent on an update replace those there)
// - https://developer.xero.com/documentation/api/accounting/creditnotes
// - https://developer.xero.com/documentation/api/accounting/types (line amount types; NONE is the
//   system defined no-tax type, "Tax Exempt", "No GST" or "No VAT", in the Global, US, NZ and UK
//   versions)
// - https://developer.xero.com/documentation/best-practices/data-integrity/multicurrency
//   (CurrencyRate is foreign currency per base currency, the inverse of the unified rate)
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: LineItem.AccountID and
//   LineItemTracking.TrackingCategoryID and TrackingOptionID
// Sandbox calls, 2026-12-20: a line's tracking named only by its category and option ids is kept,
// with the names filled in. A line's Item named by its ItemID is dropped without an error, while
// ItemCode is kept, so an item is sent by its code. An element left out keeps its value. Under
// NoTax a line without a TaxType gets the default of its account or item and is refused ("The
// TaxType code TAX002 cannot be used when Line Amount Types is set to NoTax"), so such a line names
// NONE, which was accepted (billfold#128). The Australian version has no NONE: unsettled.

import { fromMinorUnits } from '@billfold/server';
import type {
  CreditNoteUpdate,
  CurrencyCode,
  DocumentLineWrite,
  InvoiceUpdate,
  TaxMode,
} from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { JsonValue, Result } from '@billfold/server/connector';
import { currencyRateOf } from './common';

/** The tax type of a line that names no tax rate, where the tax mode needs one. */
export const NO_TAX = 'NONE';

export type Body = { readonly [key: string]: JsonValue };

/** The fields of a create or an update of any kind of document. */
export type DocumentFields = InvoiceUpdate | CreditNoteUpdate;

/** What the body needs besides the fields. */
export interface Known {
  /** The element that holds the number, for example InvoiceNumber. */
  readonly numberName: string;
  /** The currency of the amounts: that of the fields, or of the document there. */
  readonly currency: CurrencyCode;
  /** The code of each item a line names, by its id. */
  readonly codes: ReadonlyMap<string, string>;
  /** The tax mode in effect: that of the fields, or of the document there. */
  readonly taxMode: TaxMode;
}

const LINE_AMOUNT_TYPES: Readonly<Record<TaxMode, string>> = {
  exclusive: 'Exclusive',
  inclusive: 'Inclusive',
  none: 'NoTax',
};

/** The elements that have a value: one left out keeps the value there. */
export const given = (
  pairs: Readonly<Record<string, JsonValue | undefined>>,
): Body =>
  Object.fromEntries(
    Object.entries(pairs).flatMap(([name, value]): [string, JsonValue][] =>
      value === undefined ? [] : [[name, value]],
    ),
  );

const numberOf = (value: string | undefined): number | undefined =>
  value === undefined ? undefined : Number(value);

/** Minor units to major units of one currency, as a number. */
export type Money = (amount: number | undefined) => number | undefined;

/** Refused when the currency has no known minor unit. */
export function moneyIn(currency: CurrencyCode): Result<Money> {
  const unit = fromMinorUnits(1, currency);
  if (!unit.ok) {
    return unit;
  }
  const scale = 10 ** (unit.value.split('.')[1]?.length ?? 0);
  return ok(amount => (amount === undefined ? undefined : amount / scale));
}

function lineTo(
  line: DocumentLineWrite,
  { codes, taxMode }: Known,
  money: Money,
): Body {
  return {
    ...given({
      Description: line.description,
      ItemCode: line.itemId === undefined ? undefined : codes.get(line.itemId),
      AccountID: line.accountId,
      Quantity: numberOf(line.quantity),
      UnitAmount: numberOf(line.unitPrice),
      DiscountRate: numberOf(line.discountPercent),
      LineAmount: money(line.amount),
      TaxType: line.taxRateId ?? (taxMode === 'none' ? NO_TAX : undefined),
      TaxAmount: money(line.taxAmount),
    }),
    Tracking: line.tracking.map(({ categoryId, optionId }) => ({
      TrackingCategoryID: categoryId,
      TrackingOptionID: optionId,
    })),
  };
}

const statusOf = (post: boolean | undefined): string | undefined =>
  post === undefined ? undefined : post ? 'AUTHORISED' : 'DRAFT';

const linesTo = (
  lines: readonly DocumentLineWrite[],
  known: Known,
  money: Money,
): Body => ({ LineItems: lines.map(line => lineTo(line, known, money)) });

const amountTypesOf = (taxMode: TaxMode | undefined): string | undefined =>
  taxMode === undefined ? undefined : LINE_AMOUNT_TYPES[taxMode];

/** The document's elements for a create or an update, without its Type. */
export function documentBody(
  fields: DocumentFields,
  known: Known,
): Result<Body> {
  const money = moneyIn(known.currency);
  if (!money.ok) {
    return money;
  }
  const { lines } = fields;
  return ok({
    ...given({
      [known.numberName]: fields.number,
      Contact:
        fields.contactId === undefined
          ? undefined
          : { ContactID: fields.contactId },
      Date: fields.issueDate,
      DueDate: 'dueDate' in fields ? fields.dueDate : undefined,
      CurrencyCode: fields.currency,
      CurrencyRate: currencyRateOf(fields.exchangeRate),
      LineAmountTypes: amountTypesOf(fields.taxMode),
      Reference: fields.reference,
      Status: statusOf(fields.post),
    }),
    ...(lines === undefined ? {} : linesTo(lines, known, money.value)),
  });
}
