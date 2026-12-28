// Reads invoices, bills, credit notes and vendor credits.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/invoices (where, page, pageSize,
//   If-Modified-Since, unitdp)
// - https://developer.xero.com/documentation/api/accounting/creditnotes
// - https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml: unitdp on GET /Invoices,
//   /Invoices/{InvoiceID}, /CreditNotes and /CreditNotes/{CreditNoteID}
// Each kind is read from its endpoint filtered by its Type, with unit amounts to four decimal
// places. A line's tracking option named
// only by its name gets its id from the tracking categories (tracking-options.ts).
// Writes: PUT creates; POST to the document changes it, and with Status VOIDED or DELETED voids
// or deletes it (the Invoices and CreditNotes pages, "Updating", "Voiding", "Deleting"). A
// change, void or delete reads the document first, so one that is not there, or is deleted,
// answers not_found and nothing is written. A new credit is used on documents by allocations.ts. Sandbox, 2026-12-20: voiding a draft answers 400
// "Invoice not of valid status for modification", which classify answers as rejected.

import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  JsonValue,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import type {
  CreateOptions,
  CurrencyCode,
  RemoteId,
  TaxMode,
} from '@billfold/server';
import {
  Bill,
  CreditNote,
  Invoice as UnifiedInvoice,
  VendorCredit,
} from '@billfold/server';
import { z } from 'zod';
import { codeOf } from './item';
import { checkReferences } from './references';
import type { Mapped } from './map/common';
import { documentBody } from './map/document-body';
import type { Body } from './map/body';
import type { DocumentFields } from './map/document-body';
import { Credit, Invoice, documentFrom, needsOptions } from './map/document';
import type { Kind, Source } from './map/document';
import { Pagination, recordOf } from './reads';
import { writeOf } from './request';
import { allocate, planOf, unallocate } from './allocations';
import type { CreditKind, Planned } from './allocations';
import { deletedOf } from './deleted';
import type { DeletedPath } from './deleted';
import { readersOf } from './reads-then';
import type { Sources } from './reads-then';
import type { Owed } from './owed-checks';
import { optionsFor } from './tracking-options';

const Invoices: z.ZodType<Sources<Source>> = z
  .object({ Invoices: z.array(Invoice), pagination: Pagination })
  .transform(({ Invoices: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

const Credits: z.ZodType<Sources<Source>> = z
  .object({ CreditNotes: z.array(Credit), pagination: Pagination })
  .transform(({ CreditNotes: sources, pagination }) => ({
    sources,
    pageCount: pagination?.pageCount,
  }));

/** One kind of document and the endpoint it is read from. */
export interface DocumentKind<R> extends Kind<R> {
  /** The unified type, which names the operations. */
  readonly object: string;
  readonly path: DeletedPath;
  /** The element that holds the number of a document of this kind, if it has one. */
  readonly numberName?: string;
  readonly answer: z.ZodType<Sources<Source>>;
  /** For a credit, the kind of document it is used on. */
  readonly owed?: Owed;
}

/** The documents of one answer, mapped. */
export async function mappedFrom<R>(
  ctx: CallContext,
  kind: DocumentKind<R>,
  sources: readonly Source[],
): Promise<Result<readonly Mapped<R>[]>> {
  const options = await optionsFor(
    ctx,
    needsOptions(sources),
    `${kind.object}.tracking`,
  );
  return options.ok
    ? ok(sources.map(source => documentFrom(source, kind, options.value)))
    : options;
}

export const QUERY = { unitdp: '4' };
const VOIDED: Body = { Status: 'VOIDED' };

/** What a document must have to be written: what a write needs of the record. */
interface Written {
  readonly id: RemoteId;
  readonly status: string;
  readonly currency: CurrencyCode;
  readonly taxMode: TaxMode;
  readonly total: number;
}

/** The code of each item the lines name, read once each. */
export async function codesOf(
  ctx: CallContext,
  fields: DocumentFields,
): Promise<Result<ReadonlyMap<string, string>>> {
  const codes = new Map<string, string>();
  for (const [index, { itemId }] of (fields.lines ?? []).entries()) {
    if (itemId === undefined || codes.has(itemId)) {
      continue;
    }
    const code = await codeOf(ctx, itemId);
    if (!code.ok) {
      if (code.error.code !== 'not_found') {
        return code;
      }
      const path = `lines.${String(index)}.itemId`;
      const issues = [{ path, message: 'No item has this id.' }];
      return err(createError('rejected', { reason: 'other', issues }));
    }
    codes.set(itemId, code.value);
  }
  return ok(codes);
}

/** Sends one write of a document and maps the document it answers. */
export async function sent<R>(
  ctx: CallContext,
  kind: DocumentKind<R>,
  write: { readonly id?: string; readonly body: Body } & CreateOptions,
): Promise<Result<R>> {
  const { id, body, key } = write;
  const request = writeOf(ctx, {
    method: id === undefined ? 'PUT' : 'POST',
    path: id === undefined ? kind.path : `${kind.path}/${id}`,
    operation: `${kind.object}.${id === undefined ? 'create' : 'update'}`,
    query: QUERY,
    body: { [kind.path]: [body] } satisfies JsonValue,
    key,
  });
  const found = await ctx.http.json(request, kind.answer);
  if (!found.ok) {
    return found;
  }
  const records = await mappedFrom(ctx, kind, found.value.value.sources);
  return recordOf(records.ok ? ok({ records: records.value }) : records);
}

/** The body of a create or a change, with the codes of its items. */
export async function bodyOf<R>(
  ctx: CallContext,
  kind: DocumentKind<R>,
  [fields, currency, taxMode]: readonly [DocumentFields, CurrencyCode, TaxMode],
): Promise<Result<Body>> {
  const named = await checkReferences(ctx, fields);
  if (!named.ok) {
    return named;
  }
  const codes = await codesOf(ctx, fields);
  if (!codes.ok) {
    return codes;
  }
  const known = {
    numberName: kind.numberName,
    currency,
    codes: codes.value,
    taxMode,
  };
  return documentBody(fields, known);
}

type Writers<R> = Required<
  Pick<
    ObjectHandler<
      R,
      DocumentFields & {
        readonly currency: CurrencyCode;
        readonly taxMode: TaxMode;
      },
      DocumentFields
    >,
    'create' | 'update' | 'void' | 'delete'
  >
>;

/** One kind of document, and how one of them is read. */
export interface Stored<R> {
  readonly kind: DocumentKind<R>;
  readonly get: (ctx: CallContext, id: RemoteId) => Promise<Result<R>>;
}

/** Reads the document, then sends the body made from it. */
export async function changed<R>(
  ctx: CallContext,
  { kind, get }: Stored<R>,
  [id, make]: readonly [RemoteId, (there: R) => Promise<Result<Body>>],
): Promise<Result<R>> {
  const there = await get(ctx, id);
  if (!there.ok) {
    return there;
  }
  const body = await make(there.value);
  return body.ok ? await sent(ctx, kind, { id, body: body.value }) : body;
}

export async function deleted<R>(
  ctx: CallContext,
  { kind, get }: Stored<R>,
  id: RemoteId,
): Promise<Result<void>> {
  const there = await get(ctx, id);
  if (!there.ok) {
    return there;
  }
  const body = { Status: 'DELETED' };
  // The answer is the deleted document, which reads as not found.
  const answer = await sent(ctx, kind, { id, body });
  return answer.ok || answer.error.code === 'not_found'
    ? ok(undefined)
    : answer;
}

const voiding = async (): Promise<Result<Body>> =>
  await Promise.resolve(ok(VOIDED));

function writersOf<R extends Written>(stored: Stored<R>): Writers<R> {
  const { kind } = stored;
  return {
    create: async (ctx, input, options) => {
      const { currency, taxMode } = input;
      const body = await bodyOf(ctx, kind, [input, currency, taxMode]);
      return body.ok
        ? await sent(ctx, kind, {
            body: { Type: kind.type, ...body.value },
            ...options,
          })
        : body;
    },
    update: async (ctx, id, changes) => {
      const make = async (there: R) =>
        await bodyOf(ctx, kind, [
          changes,
          changes.currency ?? there.currency,
          changes.taxMode ?? there.taxMode,
        ]);
      return await changed(ctx, stored, [id, make]);
    },
    void: async (ctx, id) => await changed(ctx, stored, [id, voiding]),
    delete: async (ctx, id) => await deleted(ctx, stored, id),
  };
}

/** Whether the host sends the create again after this, as the contract tells it to. */
export const isUnsure = <T>(result: Result<T>): boolean =>
  !result.ok &&
  ['unavailable', 'timeout', 'aborted'].includes(result.error.code);

/** Deletes the allocations made and voids the credit, and logs when that was not done. */
async function undo(
  ctx: CallContext,
  credit: CreditKind,
  [id, made, voidIt]: readonly [
    string,
    readonly string[],
    () => Promise<{ readonly ok: boolean }>,
  ],
): Promise<void> {
  const undone =
    (await unallocate(ctx, credit, [id, made])) && (await voidIt()).ok;
  if (!undone) {
    ctx.logger.warn('credit_not_undone', {
      operation: `${credit.object}.create`,
      id,
    });
  }
}

/**
 * Uses a new credit on its documents. When an allocation fails, the allocations made are deleted
 * and the credit is voided, and the failure is answered. A create with a key is left as it is when the outcome is not
 * known: the host sends it again, and that finishes it. A credit voided by then would be answered as
 * the first answer had it, as if nothing was wrong.
 */
async function useCredit(
  ctx: CallContext,
  credit: CreditKind,
  [planned, voidIt]: readonly [
    Planned,
    () => Promise<{ readonly ok: boolean }>,
  ],
): Promise<Result<void>> {
  const { id, key } = planned;
  const { made, result } = await allocate(ctx, credit, planned);
  if (key !== undefined && isUnsure(result)) {
    const operation = `${credit.object}.create`;
    ctx.logger.warn('credit_not_finished', { operation, id });
  } else if (!result.ok) {
    await undo(ctx, credit, [id, made, voidIt]);
  }
  return result;
}

/**
 * The create of a credit that is used on documents: the allocations are checked, the credit is
 * created, then used.
 */
function creditCreateOf<R extends Written>(
  [kind, owed]: readonly [DocumentKind<R>, Owed],
  writers: Writers<R>,
  get: Stored<R>['get'],
): Writers<R>['create'] {
  const credit = { object: kind.object, owed };
  return async (ctx, input, options) => {
    const allocations = 'allocations' in input ? input.allocations : undefined;
    const using = { ...input, allocations, ...options };
    const plan = await planOf(ctx, credit, using);
    if (!plan.ok) {
      return plan;
    }
    const created = await writers.create(ctx, input, options);
    if (!created.ok || plan.value.bodies.length === 0) {
      return created;
    }
    const { id, total } = created.value;
    const planned = { id, total, plan: plan.value, ...options };
    const voidIt = async () => await writers.void(ctx, id, {});
    const used = await useCredit(ctx, credit, [planned, voidIt]);
    return used.ok ? await get(ctx, id) : used;
  };
}

const handlerOf = <R extends Written>(kind: DocumentKind<R>) => {
  const type = `Type=="${kind.type}"`;
  const readers = readersOf({
    object: kind.object,
    path: kind.path,
    query: QUERY,
    listQuery: { where: type },
    answer: kind.answer,
    mapAll: async (ctx, sources) => await mappedFrom(ctx, kind, sources),
  });
  const writers = writersOf({ kind, get: readers.get });
  return {
    ...readers,
    ...writers,
    ...(kind.owed === undefined
      ? {}
      : { create: creditCreateOf([kind, kind.owed], writers, readers.get) }),
    listDeleted: deletedOf({
      object: kind.object,
      path: kind.path,
      kind: type,
    }),
  };
};

export const invoices: HandlerOf<'invoice'> = handlerOf({
  object: 'invoice',
  path: 'Invoices',
  numberName: 'InvoiceNumber',
  type: 'ACCREC',
  answer: Invoices,
  schema: UnifiedInvoice,
});

export const bills: HandlerOf<'bill'> = handlerOf({
  object: 'bill',
  path: 'Invoices',
  numberName: 'InvoiceNumber',
  type: 'ACCPAY',
  answer: Invoices,
  schema: Bill,
});

export const creditNotes: HandlerOf<'credit_note'> = handlerOf({
  object: 'credit_note',
  path: 'CreditNotes',
  numberName: 'CreditNoteNumber',
  type: 'ACCRECCREDIT',
  answer: Credits,
  owed: 'invoice',
  schema: CreditNote,
});

export const vendorCredits: HandlerOf<'vendor_credit'> = handlerOf({
  object: 'vendor_credit',
  path: 'CreditNotes',
  numberName: 'CreditNoteNumber',
  type: 'ACCPAYCREDIT',
  answer: Credits,
  owed: 'bill',
  schema: VendorCredit,
});
