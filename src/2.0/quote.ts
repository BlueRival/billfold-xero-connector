// Reads, creates, changes and deletes quotes, the unified estimates.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/quotes
// - https://developer.xero.com/documentation/api/accounting/accounts and .../items (the codes)
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: "Up to 100 Quotes will be
//   returned in a single API call", and an answer says nothing about more pages
// Demo company, 2026-12-28:
// - A new quote is a DRAFT, whatever Status is sent with it, so a posted one is made SENT after.
// - A change replaces the whole quote: an element left out is emptied, a number is given anew and the
//   currency goes back to that of the organisation. Only the lines and the Status stay. The contact
//   and the date are required. So every write sends all that the quote has.
// - A Status that does not follow the one there is refused, and no quote goes back to DRAFT. Writing
//   the Status that is there is taken.
// - Xero takes changes of a quote that is accepted or invoiced, its lines too.
// - An AccountID or ItemID on a line is dropped without an error, so both go by their codes.
// - A CurrencyRate is dropped without an error: the quote gets the rate of Xero.

import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  JsonValue,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { Estimate } from '@billfold/server';
import type {
  EstimateCreate,
  EstimateUpdate,
  RemoteId,
} from '@billfold/server';
import { z } from 'zod';
import { deletedOf } from './deleted';
import { QUERY, codesOf, isUnsure, mappedFrom } from './document';
import type { DocumentKind } from './document';
import { given } from './map/body';
import type { Body } from './map/body';
import type { Mapped } from './map/common';
import { documentFrom } from './map/document';
import type { Source } from './map/document';
import { amountTypesOf, documentBody } from './map/document-body';
import type { DocumentFields } from './map/document-body';
import { QUOTE, Quote, STATUSES, stepsTo } from './map/quote';
import type { QuoteSource } from './map/quote';
import { isXeroId, recordOf, untoldPages } from './reads';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';
import { checkReferences } from './references';
import { readOf, writeOf } from './request';

const Quotes: z.ZodType<Sources<QuoteSource>> = z
  .object({ Quotes: z.array(Quote) })
  .transform(({ Quotes: sources }) => ({
    sources,
    pageCount: untoldPages(sources.length),
  }));

const KIND: DocumentKind<Estimate> = {
  object: 'estimate',
  path: 'Quotes',
  numberName: 'QuoteNumber',
  type: QUOTE,
  answer: Quotes,
  schema: Estimate,
  statuses: STATUSES,
};

/** Ids and codes of the records of one kind that have a code. */
type Coded = readonly (readonly [id: string, code: string])[];

const Accounts: z.ZodType<Coded> = z
  .object({
    Accounts: z.array(
      z.object({ AccountID: z.string(), Code: z.string().nullish() }),
    ),
  })
  .transform(({ Accounts: accounts }) =>
    accounts.flatMap(({ AccountID, Code }) =>
      typeof Code === 'string' ? [[AccountID, Code] as const] : [],
    ),
  );

const Items: z.ZodType<Coded> = z
  .object({
    Items: z.array(z.object({ ItemID: z.string(), Code: z.string() })),
  })
  .transform(({ Items: items }) =>
    items.map(({ ItemID, Code }) => [ItemID, Code] as const),
  );

/** Every record of a kind with its code, read only when one is named. */
async function codedOf(
  ctx: CallContext,
  needed: boolean,
  [path, schema]: readonly [string, z.ZodType<Coded>],
): Promise<Result<Coded>> {
  if (!needed) {
    return ok([]);
  }
  const request = readOf(ctx, { path, operation: `estimate.${path}` });
  const found = await ctx.http.json(request, schema);
  return found.ok ? ok(found.value.value) : found;
}

const ACCOUNTS = ['accounts', Accounts] as const;
const ITEMS = ['items', Items] as const;

type Ids = ReadonlyMap<string, string>;
const idsOf = (coded: Coded): Ids =>
  new Map(coded.map(([id, code]) => [code, id]));

type Line = NonNullable<QuoteSource['LineItems']>[number];

/** A line with the ids of its account and its item, where their codes are known. */
const lineWith =
  (accounts: Ids, items: Ids) =>
  (line: Line): Line => ({
    ...line,
    AccountID: accounts.get(line.AccountCode ?? ''),
    ItemID: items.get(line.ItemCode ?? ''),
  });

/** The quotes with the ids of the accounts and items that their lines name by code. */
async function withIds(
  ctx: CallContext,
  sources: readonly QuoteSource[],
): Promise<Result<readonly Source[]>> {
  const lines = sources.flatMap(({ LineItems }) => LineItems ?? []);
  const accounts = await codedOf(
    ctx,
    lines.some(({ AccountCode }) => (AccountCode ?? '') !== ''),
    ACCOUNTS,
  );
  if (!accounts.ok) {
    return accounts;
  }
  const items = await codedOf(
    ctx,
    lines.some(({ ItemCode }) => (ItemCode ?? '') !== ''),
    ITEMS,
  );
  if (!items.ok) {
    return items;
  }
  const lineOf = lineWith(idsOf(accounts.value), idsOf(items.value));
  return ok(
    sources.map(source => ({
      ...source,
      LineItems: (source.LineItems ?? []).map(lineOf),
    })),
  );
}

async function mapAll(
  ctx: CallContext,
  sources: readonly QuoteSource[],
): Promise<Result<readonly Mapped<Estimate>[]>> {
  const named = await withIds(ctx, sources);
  return named.ok ? await mappedFrom(ctx, KIND, named.value) : named;
}

const readers = readersOf({
  object: KIND.object,
  path: KIND.path,
  query: QUERY,
  listQuery: {},
  answer: Quotes,
  mapAll,
});

/** A quote as Xero gives it, and the estimate it is, without the ids of accounts and items. */
interface There {
  readonly source: QuoteSource;
  readonly estimate: Estimate;
}

function thereFrom({ sources }: Sources<QuoteSource>): Result<There> {
  const [source] = sources;
  if (source === undefined) {
    return err(createError('response_invalid'));
  }
  const records = [documentFrom(source, KIND, () => undefined)];
  const estimate = recordOf(ok({ records }));
  return estimate.ok ? ok({ source, estimate: estimate.value }) : estimate;
}

async function read(ctx: CallContext, id: RemoteId): Promise<Result<There>> {
  if (!isXeroId(id)) {
    return err(createError('not_found'));
  }
  const request = readOf(ctx, {
    path: `Quotes/${id}`,
    operation: 'estimate.get',
    query: QUERY,
  });
  const found = await ctx.http.json(request, Quotes);
  return found.ok ? thereFrom(found.value.value) : found;
}

/** All that the quote has, apart from its lines and its Status. */
const keptBody = ({ source, estimate }: There): Body =>
  given({
    ...source.kept,
    QuoteNumber: estimate.number,
    Contact: { ContactID: estimate.contactId },
    Date: estimate.issueDate,
    ExpiryDate: estimate.expiryDate,
    CurrencyCode: estimate.currency,
    LineAmountTypes: amountTypesOf(estimate.taxMode),
    Reference: estimate.reference,
  });

/** The codes of the accounts the lines name; one with no account, or no code, is refused. */
async function accountCodesOf(
  ctx: CallContext,
  { lines = [] }: DocumentFields,
): Promise<Result<ReadonlyMap<string, string>>> {
  const needed = lines.some(({ accountId }) => accountId !== undefined);
  const accounts = await codedOf(ctx, needed, ACCOUNTS);
  if (!accounts.ok) {
    return accounts;
  }
  const codes = new Map(accounts.value);
  const issues = lines.flatMap(({ accountId }, index) =>
    accountId === undefined || codes.has(accountId)
      ? []
      : [
          {
            path: `lines.${String(index)}.accountId`,
            message: 'No account with a code has this id.',
          },
        ],
  );
  return issues.length === 0
    ? ok(codes)
    : err(createError('rejected', { reason: 'other', issues }));
}

/** The body of the fields, after a read of each record that they name. */
async function bodyOf(
  ctx: CallContext,
  fields: Omit<EstimateUpdate, 'status' | 'post'>,
  { currency, taxMode }: Pick<Estimate, 'currency' | 'taxMode'>,
): Promise<Result<Body>> {
  const accountCodes = await accountCodesOf(ctx, fields);
  if (!accountCodes.ok) {
    return accountCodes;
  }
  // The accounts were read for their codes, so they are not read again.
  const lines = (fields.lines ?? []).map(
    ({ accountId: _accountId, ...line }) => line,
  );
  const named = await checkReferences(ctx, { ...fields, lines });
  if (!named.ok) {
    return named;
  }
  const codes = await codesOf(ctx, fields);
  return codes.ok
    ? documentBody(fields, {
        numberName: KIND.numberName,
        currency,
        taxMode,
        codes: codes.value,
        accountCodes: accountCodes.value,
      })
    : codes;
}

/** One write of a quote: PUT creates one, and POST changes the one with the id. */
async function write(
  ctx: CallContext,
  body: Body,
  { id, key }: { readonly id?: string; readonly key?: string },
): Promise<Result<Sources<QuoteSource>>> {
  const request = writeOf(ctx, {
    method: id === undefined ? 'PUT' : 'POST',
    path: id === undefined ? 'Quotes' : `Quotes/${id}`,
    operation: `estimate.${id === undefined ? 'create' : 'update'}`,
    query: QUERY,
    body: { Quotes: [body] } satisfies JsonValue,
    key,
  });
  const found = await ctx.http.json(request, Quotes);
  return found.ok ? ok(found.value.value) : found;
}

/** Writes the elements with each Status in turn, the lines with the first one only. */
async function writeSteps(
  ctx: CallContext,
  [id, body]: readonly [string, Body],
  steps: readonly string[],
): Promise<Result<Sources<QuoteSource>>> {
  const [first, ...rest] = steps;
  const { LineItems: _lines, ...elements } = body;
  let answer = await write(
    ctx,
    first === undefined ? body : { ...body, Status: first },
    { id },
  );
  for (const step of rest) {
    if (!answer.ok) {
      return answer;
    }
    answer = await write(ctx, { ...elements, Status: step }, { id });
  }
  return answer;
}

/** The estimate that a write answered. */
async function estimateFrom(
  ctx: CallContext,
  answer: Result<Sources<QuoteSource>>,
): Promise<Result<Estimate>> {
  if (!answer.ok) {
    return answer;
  }
  const records = await mapAll(ctx, answer.value.sources);
  return recordOf(records.ok ? ok({ records: records.value }) : records);
}

/** The steps of a change. Posting a quote that is posted already leaves its status as it is. */
function stepsOf(
  { post, status }: EstimateUpdate,
  { source: { Status: from } }: There,
): readonly string[] {
  if (status !== undefined) {
    return stepsTo(from, status);
  }
  const isDraft = from === 'DRAFT';
  if (post === undefined || post !== isDraft) {
    return [];
  }
  // Xero refuses to make a posted quote a draft again, and says why.
  return [post ? 'SENT' : 'DRAFT'];
}

/** Deletes a quote, and answers whether it is gone. */
async function remove(ctx: CallContext, there: There): Promise<Result<void>> {
  const body = { ...keptBody(there), Status: 'DELETED' };
  const answer = await write(ctx, body, { id: there.source.id });
  return answer.ok ? ok(undefined) : answer;
}

type Handler = ObjectHandler<Estimate, EstimateCreate, EstimateUpdate>;

/**
 * Makes a new quote open. When that fails the quote is deleted, and the failure is answered. With a
 * key it is left as it is when the outcome is not known: the host sends the create again, and that
 * finishes it.
 */
async function open(
  ctx: CallContext,
  there: There,
  key: string | undefined,
): Promise<Result<Sources<QuoteSource>>> {
  const { id } = there.source;
  const opened = await writeSteps(ctx, [id, keptBody(there)], ['SENT']);
  if (opened.ok || (key !== undefined && isUnsure(opened))) {
    return opened;
  }
  const gone = await remove(ctx, there);
  if (!gone.ok) {
    const operation = 'estimate.create';
    ctx.logger.warn('estimate_not_undone', { operation, id });
  }
  return opened;
}

const create: Handler['create'] = async (ctx, input, options) => {
  const { post, ...fields } = input;
  const body = await bodyOf(ctx, fields, input);
  if (!body.ok) {
    return body;
  }
  const made = await write(ctx, body.value, { ...options });
  if (!made.ok || !post) {
    return await estimateFrom(ctx, made);
  }
  const there = thereFrom(made.value);
  return there.ok
    ? await estimateFrom(ctx, await open(ctx, there.value, options?.key))
    : there;
};

const update: Handler['update'] = async (ctx, id, changes) => {
  const there = await read(ctx, id);
  if (!there.ok) {
    return there;
  }
  const { post: _post, status: _status, ...fields } = changes;
  const { estimate } = there.value;
  const body = await bodyOf(ctx, fields, { ...estimate, ...fields });
  if (!body.ok) {
    return body;
  }
  const whole = { ...keptBody(there.value), ...body.value };
  const steps = stepsOf(changes, there.value);
  return await estimateFrom(ctx, await writeSteps(ctx, [id, whole], steps));
};

export const estimates: HandlerOf<'estimate'> = {
  ...readers,
  create,
  update,
  delete: async (ctx, id) => {
    const there = await read(ctx, id);
    return there.ok ? await remove(ctx, there.value) : there;
  },
  listDeleted: deletedOf({
    object: KIND.object,
    path: KIND.path,
    byStatus: true,
  }),
};
