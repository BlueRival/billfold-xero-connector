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
// it is sent NoTax.

import { fromMinorUnits } from '@billfold/server';
import type {
  CurrencyCode,
  JournalEntryUpdate,
  JournalLineWrite,
} from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { JsonValue, Result } from '@billfold/server/connector';
import { NO_TAX } from './document-body';
import type { Body } from './document-body';

/** The TaxType element, when there is a tax type to name. */
const given = (taxType: string | undefined): Body =>
  taxType === undefined ? {} : { TaxType: taxType };

/** The elements of one line, or the refusal of a currency with no known minor unit. */
function lineTo(
  line: JournalLineWrite,
  [currency, taxed]: readonly [CurrencyCode, boolean],
): Result<Body> {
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
    ...given(line.taxRateId ?? (taxed ? NO_TAX : undefined)),
    Tracking: line.tracking.map(({ categoryId, optionId }) => ({
      TrackingCategoryID: categoryId,
      TrackingOptionID: optionId,
    })),
  });
}

/** The lines of a write with their line amount type, or the first refusal. */
function linesTo(
  lines: readonly JournalLineWrite[],
  currency: CurrencyCode,
): Result<Body> {
  const taxed = lines.some(line => line.taxRateId !== undefined);
  const body: JsonValue[] = [];
  for (const line of lines) {
    const one = lineTo(line, [currency, taxed]);
    if (!one.ok) {
      return one;
    }
    body.push(one.value);
  }
  return ok({
    LineAmountTypes: taxed ? 'Exclusive' : 'NoTax',
    JournalLines: body,
  });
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
    ...lines?.value,
  });
}
