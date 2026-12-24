// Maps manual journals from Xero.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/manualjournals ("LineAmount: total for
//   line. Debits are positive, credits are negative value")
// - https://developer.xero.com/documentation/api/accounting/types (Manual Journal Status Codes:
//   DRAFT, POSTED, "DELETED: A Deleted Draft ManualJournal", "VOIDED: A Voided Posted ManualJournal")
// A manual journal names no currency, so it is in the base currency of the organisation, which the
// caller passes. TaxAmount has the sign of its line; LineAmount holds it when LineAmountTypes is
// Inclusive, and else not (demo company, 2026-12-23). A line that moves no money, such as a blank line, has no unified equivalent.

import { JournalEntry } from '@billfold/server';
import type { CurrencyCode } from '@billfold/server';
import { z } from 'zod';
import { LEFT_OUT, dateOf, minorOf, present, timesOf } from './common';
import type { Mapped } from './common';
import { Tracking, namesOnly, trackingFrom } from './tracking';
import type { OptionOf } from './tracking';

const Line = z.object({
  LineAmount: z.number(),
  TaxAmount: z.number().nullish(),
  AccountID: z.string().nullish(),
  Description: z.string().nullish(),
  TaxType: z.string().nullish(),
  Tracking: z.array(Tracking).readonly().optional(),
});
type Line = z.infer<typeof Line>;

export const JournalSource = z.object({
  ManualJournalID: z.string(),
  Date: z.string(),
  Status: z.string(),
  Narration: z.string().nullish(),
  LineAmountTypes: z.string().nullish(),
  UpdatedDateUTC: z.string().optional(),
  JournalLines: z.array(Line).readonly().optional(),
});
/** A manual journal as Xero gives it. */
export type JournalSource = z.infer<typeof JournalSource>;

const STATUSES: Readonly<Record<string, JournalEntry['status']>> = {
  DRAFT: 'draft',
  POSTED: 'posted',
  VOIDED: 'void',
};

/** What every line of one journal shares. */
interface LineContext {
  readonly currency: CurrencyCode;
  readonly inclusive: boolean;
  readonly optionOf: OptionOf | undefined;
}

function lineFrom(
  line: Line,
  { currency, inclusive, optionOf }: LineContext,
): object {
  const given = minorOf(Math.abs(line.LineAmount), currency);
  const tax = minorOf(Math.abs(line.TaxAmount ?? 0), currency);
  return present({
    accountId: line.AccountID,
    side: line.LineAmount < 0 ? 'credit' : 'debit',
    amount: inclusive ? given - tax : given,
    description: line.Description,
    taxRateId: line.TaxType,
    taxAmount: tax === 0 ? undefined : tax,
    tracking: trackingFrom(line.Tracking, optionOf),
  });
}

/** The unified journal entry, left out when it is a deleted draft. */
export function journalFrom(
  source: JournalSource,
  currency: CurrencyCode,
  optionOf: OptionOf | undefined,
): Mapped<JournalEntry> {
  const status = STATUSES[source.Status];
  if (status === undefined) {
    return LEFT_OUT;
  }
  const context = {
    currency,
    inclusive: source.LineAmountTypes === 'Inclusive',
    optionOf,
  };
  const lines = (source.JournalLines ?? [])
    .filter(({ LineAmount }) => LineAmount !== 0)
    .map(line => lineFrom(line, context));
  return JournalEntry.safeParse({
    ...present({
      id: source.ManualJournalID,
      ...timesOf(source),
      date: dateOf(source.Date),
      memo: source.Narration,
    }),
    currency,
    status,
    lines,
  }).data;
}

/** Whether a line of a journal names a tracking option only by its name. */
export const needsOptions = (sources: readonly JournalSource[]): boolean =>
  namesOnly(
    sources.flatMap(({ JournalLines }) =>
      (JournalLines ?? []).map(({ Tracking: tracking }) => tracking),
    ),
  );
