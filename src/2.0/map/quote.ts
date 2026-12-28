// Maps quotes from Xero, and says which statuses a quote goes through.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/quotes (the elements, and the valid
//   status changes)
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: Quote
// Demo company, 2026-12-28: a line names its account and its item by their codes only, and the tax
// mode reads as EXCLUSIVE, INCLUSIVE or NONE.

import type { EstimateStatus } from '@billfold/server';
import { z } from 'zod';
import { Untyped } from './document';
import type { Source } from './document';

const Text = z.string().nullish();

/** What a change of a quote has to send back, and the unified estimate does not have. */
export interface Kept {
  readonly Title?: string | null | undefined;
  readonly Summary?: string | null | undefined;
  readonly Terms?: string | null | undefined;
  readonly BrandingThemeID?: string | null | undefined;
}

export interface QuoteSource extends Source {
  readonly kept: Kept;
}

/** The Type that a quote is given here, since Xero gives it none. */
export const QUOTE = 'QUOTE';

const AMOUNT_TYPES: Readonly<Record<string, string>> = {
  EXCLUSIVE: 'Exclusive',
  INCLUSIVE: 'Inclusive',
  NONE: 'NoTax',
};

export const Quote = z
  .object({
    ...Untyped,
    QuoteID: z.string(),
    QuoteNumber: Text,
    ExpiryDate: Text,
    Title: Text,
    Summary: Text,
    Terms: Text,
    BrandingThemeID: Text,
  })
  .transform(
    ({
      QuoteID,
      QuoteNumber,
      ExpiryDate,
      Title,
      Summary,
      Terms,
      BrandingThemeID,
      LineAmountTypes,
      ...rest
    }): QuoteSource => ({
      ...rest,
      Type: QUOTE,
      LineAmountTypes: AMOUNT_TYPES[LineAmountTypes] ?? LineAmountTypes,
      id: QuoteID,
      number: QuoteNumber,
      expiryDate: ExpiryDate,
      kept: { Title, Summary, Terms, BrandingThemeID },
    }),
  );

// A DELETED quote has no unified equivalent.
export const STATUSES: Readonly<Record<string, EstimateStatus>> = {
  DRAFT: 'draft',
  SENT: 'open',
  ACCEPTED: 'accepted',
  DECLINED: 'declined',
  INVOICED: 'invoiced',
};

// Every quote can become SENT, and each of these follows the one before it.
const WAYS: Readonly<Record<string, readonly string[]>> = {
  open: ['SENT'],
  accepted: ['SENT', 'ACCEPTED'],
  declined: ['SENT', 'DECLINED'],
  invoiced: ['SENT', 'ACCEPTED', 'INVOICED'],
};

/** The statuses to write, one after the other, that take a quote from its Status to a unified one. */
export function stepsTo(from: string, status: string): readonly string[] {
  const way = WAYS[status] ?? [];
  return way.slice(way.indexOf(from) + 1);
}
