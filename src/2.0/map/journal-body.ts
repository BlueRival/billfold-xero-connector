// A unified journal entry to the body of a manual journal write.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/manualjournals (POST and PUT
//   ManualJournals: Narration and JournalLines are mandatory, "at least two individual JournalLine
//   sub-elements"; Date; Status; on a line, "LineAmount: total for line. Debits are positive,
//   credits are negative value", Description, TaxType and Tracking)
//   LineAmountTypes: "NoTax by default if you don't specify this element")
// - https://developer.xero.com/documentation/api/accounting/types (Manual Journal Status Codes;
//   line amount types: "Exclusive Line items are exclusive of tax")
// Sandbox calls, 2026-12-20 (billfold#120): a line named by its AccountID is kept, and so is its
// tracking named by category and option ids. An element left out keeps its value on a change, and
// the lines sent on a change replace those there.
// Under NoTax Xero refused a line with a tax type and read OUTPUT back as NONE (live run,
// billfold#129). With lines, the journal is sent Exclusive when a line names a tax rate: a draft
// sent so was accepted and kept each LineAmount, the amount posted to the account (sandbox call).
// Then a line without a tax rate names NONE, so the default of its account adds no tax. Otherwise
// it is sent NoTax. A TaxAmount that is sent is kept, with the sign of its line; without one Xero
// works it out from the rate. The lines with their tax must come to 0, for a draft too (demo
// company, 2026-12-23).

import type {
  CurrencyCode,
  JournalEntryUpdate,
  JournalLineWrite,
} from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { Result } from '@billfold/server/connector';
import { given } from './body';
import type { Body } from './body';
import { moneyIn, NO_TAX } from './document-body';
import type { Money } from './document-body';

/** The elements of one line. Debits are positive and credits negative, and so is their tax. */
function lineTo(line: JournalLineWrite, money: Money, taxed: boolean): Body {
  const sign = line.side === 'debit' ? 1 : -1;
  return {
    ...given({
      Description: line.description,
      LineAmount: money(sign * line.amount),
      AccountID: line.accountId,
      TaxType: line.taxRateId ?? (taxed ? NO_TAX : undefined),
      TaxAmount:
        line.taxAmount === undefined ? undefined : money(sign * line.taxAmount),
    }),
    Tracking: line.tracking.map(({ categoryId, optionId }) => ({
      TrackingCategoryID: categoryId,
      TrackingOptionID: optionId,
    })),
  };
}

/** The lines of a write with their line amount type, or the refusal of a currency with no known minor unit. */
function linesTo(
  lines: readonly JournalLineWrite[],
  currency: CurrencyCode,
): Result<Body> {
  const money = moneyIn(currency);
  if (!money.ok) {
    return money;
  }
  const taxed = lines.some(line => line.taxRateId !== undefined);
  return ok({
    LineAmountTypes: taxed ? 'Exclusive' : 'NoTax',
    JournalLines: lines.map(line => lineTo(line, money.value, taxed)),
  });
}

const statusOf = (post: boolean): string => (post ? 'POSTED' : 'DRAFT');

/** The journal's elements for a create or a change, in the currency of the journal. */
export function journalBody(
  fields: JournalEntryUpdate,
  currency: CurrencyCode,
): Result<Body> {
  const { lines, memo, date, post } = fields;
  const sent = lines === undefined ? ok<Body>({}) : linesTo(lines, currency);
  if (!sent.ok) {
    return sent;
  }
  return ok({
    ...given({
      Narration: memo,
      Date: date,
      Status: post === undefined ? undefined : statusOf(post),
    }),
    ...sent.value,
  });
}
