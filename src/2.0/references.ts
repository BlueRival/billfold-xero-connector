// Before a document or a manual journal is written, reads each record its input names, once each, so that one that is
// not there is refused at its field and nothing is sent.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/contacts (GET Contacts/{ContactID})
// - https://developer.xero.com/documentation/api/accounting/accounts (GET Accounts/{AccountID})
// - https://developer.xero.com/documentation/api/accounting/taxrates ("GET .../TaxRates/INPUT2")
// - https://developer.xero.com/documentation/api/accounting/trackingcategories
//   (GET TrackingCategories/{TrackingCategoryID}, with its Options)
// Sandbox calls, 2026-12-20 (billfold#117), each a draft PUT Invoices: an unknown AccountID is
// removed from the line with only a warning, and an unknown TrackingOptionID is dropped with none;
// an unknown contact or TaxType is refused without naming the field. TaxRates/{unknown} is 404.
// Items are read for their codes in document.ts.

import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import type { TrackingRef } from '@billfold/server';
import { readById, readOne } from './reads';
import type { Listed } from './reads';

/** One record the input names: where, how it is read, and what the refusal says. */
interface Named {
  readonly path: string;
  readonly key: string;
  readonly read: (ctx: CallContext) => Promise<Result<ReadonlySet<string>>>;
  /** For a tracking option: the option that must be in the category. */
  readonly option?: string;
  readonly message: string;
}

/** An answer of one record, read for the ids of what it holds (a category's options) or nothing. */
const answerOf = (
  collection: string,
  record: z.ZodType<ReadonlySet<string>>,
): z.ZodType<Listed<ReadonlySet<string>>> =>
  z
    .object({ [collection]: z.array(record) })
    .transform(answer => ({ records: Object.values(answer).flat() }));

const NOTHING = z.object({}).transform((): ReadonlySet<string> => new Set());
const OPTIONS = z
  .object({
    Options: z.array(z.object({ TrackingOptionID: z.string() })).default([]),
  })
  .transform(
    ({ Options }): ReadonlySet<string> =>
      new Set(Options.map(({ TrackingOptionID }) => TrackingOptionID)),
  );

const byId =
  (
    [collection, operation]: readonly [string, string],
    record: z.ZodType<ReadonlySet<string>>,
  ) =>
  (id: string) =>
  async (ctx: CallContext) =>
    await readById(ctx, [collection, id], {
      operation,
      schema: answerOf(collection, record),
    });

const contact = byId(['Contacts', 'contact.get'], NOTHING);
const account = byId(['Accounts', 'account.get'], NOTHING);
const category = byId(['TrackingCategories', 'tracking_category.get'], OPTIONS);
const taxRate = (code: string) => async (ctx: CallContext) =>
  await readOne(ctx, `TaxRates/${encodeURIComponent(code)}`, {
    operation: 'tax_rate.get',
    schema: answerOf('TaxRates', NOTHING),
  });

/** What a line of a write names. */
interface Line {
  readonly accountId?: string;
  readonly taxRateId?: string;
  readonly tracking: readonly TrackingRef[];
}

/** What a write names: a contact, and records on its lines. */
export interface Referencing {
  readonly contactId?: string;
  readonly lines?: readonly Line[];
}

/** Tax rates by the paths of the fields that name them. */
type TaxRates = Readonly<Record<string, string | undefined>>;

const taxNames = (rates: TaxRates): readonly Named[] =>
  Object.entries(rates).flatMap(([path, id]) =>
    id === undefined
      ? []
      : [
          {
            path,
            key: `tax ${id}`,
            read: taxRate(id),
            message: 'No tax rate has this id.',
          },
        ],
  );

/** What one line names, in the order of its fields. */
const lineNames = (line: Line, at: string): readonly Named[] => [
  ...(line.accountId === undefined
    ? []
    : [
        {
          path: `${at}.accountId`,
          key: `account ${line.accountId}`,
          read: account(line.accountId),
          message: 'No account has this id.',
        },
      ]),
  ...taxNames({ [`${at}.taxRateId`]: line.taxRateId }),
  ...line.tracking.map(({ categoryId, optionId }, index) => ({
    path: `${at}.tracking.${String(index)}.optionId`,
    key: `category ${categoryId}`,
    read: category(categoryId),
    option: optionId,
    message: 'No option of this tracking category has this id.',
  })),
];

/** Every record the fields name, in the order of the fields. */
const namesOf = (fields: Referencing): readonly Named[] => [
  ...(fields.contactId === undefined
    ? []
    : [
        {
          path: 'contactId',
          key: `contact ${fields.contactId}`,
          read: contact(fields.contactId),
          message: 'No contact has this id.',
        },
      ]),
  ...(fields.lines ?? []).flatMap((line, index) =>
    lineNames(line, `lines.${String(index)}`),
  ),
];

/** Whether the record read holds what the input names; a record not there holds nothing. */
const holds = (found: ReadonlySet<string> | undefined, { option }: Named) =>
  found !== undefined && (option === undefined || found.has(option));

/** What a record holds, or nothing when it is not there. */
async function heldBy(
  ctx: CallContext,
  named: Named,
): Promise<Result<ReadonlySet<string> | undefined>> {
  const found = await named.read(ctx);
  return found.ok || found.error.code !== 'not_found' ? found : ok(undefined);
}

/** Reads each record that is named once, and refuses the first one that is not there. */
async function checkNamed(
  ctx: CallContext,
  names: readonly Named[],
): Promise<Result<void>> {
  const read = new Map<string, ReadonlySet<string> | undefined>();
  for (const named of names) {
    if (!read.has(named.key)) {
      const found = await heldBy(ctx, named);
      if (!found.ok) {
        return found;
      }
      read.set(named.key, found.value);
    }
    if (!holds(read.get(named.key), named)) {
      const issues = [{ path: named.path, message: named.message }];
      return err(createError('rejected', { reason: 'other', issues }));
    }
  }
  return ok(undefined);
}

/** Checks the records that a document or a manual journal names. */
export const checkReferences = async (
  ctx: CallContext,
  fields: Referencing,
): Promise<Result<void>> => await checkNamed(ctx, namesOf(fields));

/** Checks the tax rates that an account or an item names. */
export const checkTaxRates = async (
  ctx: CallContext,
  rates: TaxRates,
): Promise<Result<void>> => await checkNamed(ctx, taxNames(rates));
