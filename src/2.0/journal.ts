// Reads manual journals.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/manualjournals (page: "100 manual
//   journals will be returned per call as the default when the page parameter is used",
//   If-Modified-Since, and "By using paging all the journal line details for each manual journal
//   are returned")
// - https://developer.xero.com/documentation/api/accounting/organisation (BaseCurrency)
// The currency of a journal is the base currency of the organisation, read once for each answer
// that holds a journal.

import { CurrencyCode, JournalEntry } from 'billfold';
import { createError, err, ok } from 'billfold/connector';
import type { CallContext, HandlerOf, Result } from 'billfold/connector';
import { z } from 'zod';
import { classify } from './classify';
import type { Mapped } from './map/common';
import { JournalSource, journalFrom, needsOptions } from './map/journal';
import { Pagination } from './reads';
import { deletedOf } from './deleted';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';
import { readOf } from './request';
import { optionsFor } from './tracking-options';

const Journals: z.ZodType<Sources<JournalSource>> = z
  .object({ ManualJournals: z.array(JournalSource), pagination: Pagination })
  .transform(({ ManualJournals: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

const BaseCurrency = z
  .object({ Organisations: z.array(z.object({ BaseCurrency: z.string() })) })
  .transform(({ Organisations }) =>
    CurrencyCode.safeParse(Organisations[0]?.BaseCurrency),
  );

/** The base currency of the organisation. */
async function currencyOf(ctx: CallContext): Promise<Result<CurrencyCode>> {
  const request = readOf(ctx, {
    path: 'Organisation',
    operation: 'journal_entry.currency',
  });
  const found = await ctx.http.json(request, BaseCurrency, classify);
  if (!found.ok) {
    return found;
  }
  const currency = found.value.value;
  return currency.success
    ? ok(currency.data)
    : err(createError('response_invalid'));
}

/** The journals of one answer, mapped. */
async function mappedFrom(
  ctx: CallContext,
  sources: readonly JournalSource[],
): Promise<Result<readonly Mapped<JournalEntry>[]>> {
  if (sources.length === 0) {
    return ok([]);
  }
  const currency = await currencyOf(ctx);
  if (!currency.ok) {
    return currency;
  }
  const options = await optionsFor(
    ctx,
    needsOptions(sources),
    'journal_entry.tracking',
  );
  return options.ok
    ? ok(
        sources.map(source =>
          journalFrom(source, currency.value, options.value),
        ),
      )
    : options;
}

export const journalEntries: HandlerOf<'journal_entry'> = {
  ...readersOf({
    object: 'journal_entry',
    path: 'ManualJournals',
    query: {},
    listQuery: {},
    answer: Journals,
    mapAll: mappedFrom,
  }),
  listDeleted: deletedOf({ object: 'journal_entry', path: 'ManualJournals' }),
};
