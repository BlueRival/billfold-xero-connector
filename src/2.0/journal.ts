// Reads and writes manual journals.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/manualjournals (page: "100 manual
//   journals will be returned per call as the default when the page parameter is used",
//   If-Modified-Since, and "By using paging all the journal line details for each manual journal
//   are returned"; PUT ManualJournals creates, POST ManualJournals/{id} changes)
// - https://developer.xero.com/documentation/api/accounting/types (Manual Journal Status Codes:
//   "DELETED: A Deleted Draft ManualJournal", "VOIDED: A Voided Posted ManualJournal")
// The currency of a journal is the base currency of the organisation, read once for each answer
// that holds a journal, so a new journal in any other currency is refused at its field.
// Sandbox calls, 2026-12-20 (billfold#120): a draft or a posted journal can be changed; a posted
// one is voided and a draft deleted with its Status, and either the other way round answers 400
// "The status 'VOIDED' cannot be applied to the document", which classify answers as rejected. An
// unknown AccountID is kept as a line with no account, so the accounts, tax rates and tracking a
// write names are read first (references.ts). A change, void or delete reads the journal first,
// so one that is not there, or is deleted, answers not_found and nothing is written.

import type {
  CurrencyCode,
  JournalEntry,
  RemoteId,
  CreateOptions,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { currencyOf } from './currency';
import type { Mapped } from './map/common';
import type { Body } from './map/document-body';
import { JournalSource, journalFrom, needsOptions } from './map/journal';
import { journalBody } from './map/journal-body';
import { Pagination, recordOf } from './reads';
import { deletedOf } from './deleted';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';
import { checkReferences } from './references';
import { writeOf } from './request';
import { optionsFor } from './tracking-options';

const Journals: z.ZodType<Sources<JournalSource>> = z
  .object({ ManualJournals: z.array(JournalSource), pagination: Pagination })
  .transform(({ ManualJournals: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

/** The journals of one answer in a known currency, mapped. */
async function mappedIn(
  ctx: CallContext,
  sources: readonly JournalSource[],
  currency: CurrencyCode,
): Promise<Result<readonly Mapped<JournalEntry>[]>> {
  const options = await optionsFor(
    ctx,
    needsOptions(sources),
    'journal_entry.tracking',
  );
  return options.ok
    ? ok(sources.map(source => journalFrom(source, currency, options.value)))
    : options;
}

/** The journals of one answer, mapped. */
async function mappedFrom(
  ctx: CallContext,
  sources: readonly JournalSource[],
): Promise<Result<readonly Mapped<JournalEntry>[]>> {
  if (sources.length === 0) {
    return ok([]);
  }
  const currency = await currencyOf(ctx, 'journal_entry.currency');
  return currency.ok ? await mappedIn(ctx, sources, currency.value) : currency;
}

const PATH = 'ManualJournals';

/** Sends one write of a journal and maps the journal it answers. */
async function sent(
  ctx: CallContext,
  [id, currency]: readonly [RemoteId | undefined, CurrencyCode],
  { body, key }: { readonly body: Body } & CreateOptions,
): Promise<Result<JournalEntry>> {
  const request = writeOf(ctx, {
    method: id === undefined ? 'PUT' : 'POST',
    path: id === undefined ? PATH : `${PATH}/${id}`,
    operation: `journal_entry.${id === undefined ? 'create' : 'update'}`,
    body: { [PATH]: [body] },
    key,
  });
  const found = await ctx.http.json(request, Journals);
  if (!found.ok) {
    return found;
  }
  const records = await mappedIn(ctx, found.value.value.sources, currency);
  return recordOf(records.ok ? ok({ records: records.value }) : records);
}

/** The body of a create or a change, once each record it names is there. */
async function bodyOf(
  ctx: CallContext,
  fields: Parameters<typeof journalBody>[0],
  currency: CurrencyCode,
): Promise<Result<Body>> {
  const named = await checkReferences(ctx, fields);
  return named.ok ? journalBody(fields, currency) : named;
}

const readers = readersOf({
  object: 'journal_entry',
  path: PATH,
  query: {},
  listQuery: {},
  answer: Journals,
  mapAll: mappedFrom,
});

/** Reads the journal, then sends the body made for it. */
async function after(
  ctx: CallContext,
  id: RemoteId,
  make: (there: JournalEntry) => Promise<Result<Body>>,
): Promise<Result<JournalEntry>> {
  const there = await readers.get(ctx, id);
  if (!there.ok) {
    return there;
  }
  const body = await make(there.value);
  return body.ok
    ? await sent(ctx, [id, there.value.currency], { body: body.value })
    : body;
}

const status = (value: string) => async () =>
  await Promise.resolve(ok({ Status: value }));

export const journalEntries: HandlerOf<'journal_entry'> = {
  ...readers,
  create: async (ctx, input, options) => {
    const home = await currencyOf(ctx, 'journal_entry.currency');
    if (!home.ok) {
      return home;
    }
    if (input.currency !== home.value) {
      const message = `A journal entry must be in the home currency of the company, ${home.value}.`;
      const issues = [{ path: 'currency', message }];
      return err(createError('rejected', { reason: 'other', issues }));
    }
    const body = await bodyOf(ctx, input, home.value);
    return body.ok
      ? await sent(ctx, [undefined, home.value], {
          body: body.value,
          ...options,
        })
      : body;
  },
  update: async (ctx, id, changes) =>
    await after(
      ctx,
      id,
      async there => await bodyOf(ctx, changes, there.currency),
    ),
  void: async (ctx, id) => await after(ctx, id, status('VOIDED')),
  delete: async (ctx, id) => {
    const there = await readers.get(ctx, id);
    if (!there.ok) {
      return there;
    }
    // The answer is the deleted draft, which reads as not found.
    const body = { Status: 'DELETED' };
    const deleted = await sent(ctx, [id, there.value.currency], { body });
    return deleted.ok || deleted.error.code === 'not_found'
      ? ok(undefined)
      : deleted;
  },
  listDeleted: deletedOf({ object: 'journal_entry', path: PATH }),
};
