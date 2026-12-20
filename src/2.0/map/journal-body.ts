// A unified journal entry to the body of a manual journal write.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/manualjournals (POST and PUT
//   ManualJournals: Narration and JournalLines are mandatory, "at least two individual JournalLine
//   sub-elements"; Date; Status; on a line, "LineAmount: total for line. Debits are positive,
//   credits are negative value", Description, TaxType and Tracking)
// - https://developer.xero.com/documentation/api/accounting/types (Manual Journal Status Codes)
// Sandbox calls, 2026-12-20 (billfold#120): a line named by its AccountID is kept, and so is its
// tracking named by category and option ids. An element left out keeps its value on a change, and
// the lines sent on a change replace those there. LineAmountTypes is left to its default, NoTax, so
// each line posts its own amount.

import { fromMinorUnits } from 'billfold';
import type {
  CurrencyCode,
  JournalEntryUpdate,
  JournalLineWrite,
} from 'billfold';
import { ok } from 'billfold/connector';
import type { JsonValue, Result } from 'billfold/connector';
import type { Body } from './document-body';

/** The elements of one line, or the refusal of a currency with no known minor unit. */
function lineTo(line: JournalLineWrite, currency: CurrencyCode): Result<Body> {
  const amount = fromMinorUnits(line.amount, currency);
  if (!amount.ok) {
    return amount;
  }
  const value = Number(amount.value);
  return ok({
    ...(line.description === undefined
      ? {}
      : { Description: line.description }),
    LineAmount: line.side === 'debit' ? value : -value,
    AccountID: line.accountId,
    ...(line.taxRateId === undefined ? {} : { TaxType: line.taxRateId }),
    Tracking: line.tracking.map(({ categoryId, optionId }) => ({
      TrackingCategoryID: categoryId,
      TrackingOptionID: optionId,
    })),
  });
}

/** The lines of a write, or the first refusal. */
function linesTo(
  lines: readonly JournalLineWrite[],
  currency: CurrencyCode,
): Result<JsonValue[]> {
  const body: JsonValue[] = [];
  for (const line of lines) {
    const one = lineTo(line, currency);
    if (!one.ok) {
      return one;
    }
    body.push(one.value);
  }
  return ok(body);
}

/** The journal's elements for a create or a change, in the currency of the journal. */
export function journalBody(
  fields: JournalEntryUpdate,
  currency: CurrencyCode,
): Result<Body> {
  const lines =
    fields.lines === undefined ? undefined : linesTo(fields.lines, currency);
  if (lines !== undefined && !lines.ok) {
    return lines;
  }
  return ok({
    ...(fields.memo === undefined ? {} : { Narration: fields.memo }),
    ...(fields.date === undefined ? {} : { Date: fields.date }),
    ...(fields.post === undefined
      ? {}
      : { Status: fields.post ? 'POSTED' : 'DRAFT' }),
    ...(lines === undefined ? {} : { JournalLines: lines.value }),
  });
}
