// Checks money put against invoices or bills before anything is written: a payment, or the
// allocations of a credit.
// Written from https://developer.xero.com/documentation/api/accounting/payments ("Amount" is "in
// the currency of the Invoice") and
// https://developer.xero.com/documentation/api/accounting/creditnotes (an allocation is applied to
// an invoice of the same contact). Xero takes the contact and the currency from the document, and
// refuses more than the document still owes (sandbox, 2026-12-20), so each document is read first
// and a mismatch is refused in unified terms.

import { toMinorUnits } from '@billfold/server';
import type { BillfoldError, CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT } from './map/common';
import { readById } from './reads';
import type { Listed } from './reads';

type Issue = NonNullable<BillfoldError['issues']>[number];

/** The kind of document money is put against. */
export type Owed = 'invoice' | 'bill';

/** Money put against documents of one contact, in one currency. */
export interface Putting {
  readonly contactId?: string | undefined;
  readonly currency: CurrencyCode;
  readonly allocations: readonly {
    readonly documentId: string;
    readonly amount: number;
  }[];
}

const TYPES: Readonly<Record<Owed, string>> = {
  invoice: 'ACCREC',
  bill: 'ACCPAY',
};

/** What money is checked against, of the document it is put against. */
const Owing = z.object({
  Type: z.string(),
  Contact: z.object({ ContactID: z.string() }),
  CurrencyCode: z.string(),
  AmountDue: z.number(),
});
type Owing = z.infer<typeof Owing>;

const answerOf = (owed: Owed): z.ZodType<Listed<Owing>> =>
  z.object({ Invoices: z.array(Owing) }).transform(({ Invoices: found }) => ({
    records: found.map(source =>
      source.Type === TYPES[owed] ? source : LEFT_OUT,
    ),
  }));

const OTHER_CONTACT = 'This is not the contact of the document.';
const OTHER_CURRENCY = 'This is not the currency of the document.';
const OVER = 'This is more than the document still owes.';

const refused = (
  reason: 'other' | 'over_allocated',
  issues: readonly Issue[],
) => err(createError('rejected', { reason, issues }));

/** What a document still owes, in minor units. One that cannot be exact is NaN, which nothing is over. */
const dueOf = (owing: Owing, currency: CurrencyCode): number => {
  const due = toMinorUnits(String(owing.AmountDue), currency);
  return due.ok ? due.value : Number.NaN;
};

/** The issues of a document that is not of the contact or the currency. */
const mismatchOf = (putting: Putting, owing: Owing): readonly Issue[] => [
  ...(putting.contactId === undefined ||
  owing.Contact.ContactID === putting.contactId
    ? []
    : [{ path: 'contactId', message: OTHER_CONTACT }]),
  ...(owing.CurrencyCode === putting.currency
    ? []
    : [{ path: 'currency', message: OTHER_CURRENCY }]),
];

/** The document an allocation names, or a refusal when there is none of its kind. */
async function owingOf(
  ctx: CallContext,
  [object, owed]: readonly [string, Owed],
  [documentId, index]: readonly [string, number],
): Promise<Result<Owing>> {
  const found = await readById(ctx, ['Invoices', documentId], {
    operation: `${object}.create`,
    schema: answerOf(owed),
  });
  if (found.ok || found.error.code !== 'not_found') {
    return found;
  }
  const path = `allocations.${String(index)}.documentId`;
  return refused('other', [{ path, message: `No ${owed} has this id.` }]);
}

/** What the document of an allocation owes now, or a refusal of the document. */
async function dueNow(
  ctx: CallContext,
  of: readonly [string, Owed],
  [putting, documentId, index]: readonly [Putting, string, number],
): Promise<Result<number>> {
  const owing = await owingOf(ctx, of, [documentId, index]);
  if (!owing.ok) {
    return owing;
  }
  const mismatch = mismatchOf(putting, owing.value);
  return mismatch.length > 0
    ? refused('other', mismatch)
    : ok(dueOf(owing.value, putting.currency));
}

/**
 * Reads each document once and refuses, in this order, a missing document or one of the other
 * kind, another contact or currency, and more than a document still owes after the allocations
 * before it.
 */
export async function checkOwed(
  ctx: CallContext,
  of: readonly [string, Owed],
  putting: Putting,
): Promise<Result<void>> {
  const left = new Map<string, number>();
  const over: Issue[] = [];
  for (const [index, { documentId, amount }] of putting.allocations.entries()) {
    const known = left.get(documentId);
    const due =
      known === undefined
        ? await dueNow(ctx, of, [putting, documentId, index])
        : ok(known);
    if (!due.ok) {
      return due;
    }
    if (amount > due.value) {
      over.push({ path: `allocations.${String(index)}.amount`, message: OVER });
    }
    left.set(documentId, due.value - amount);
  }
  return over.length > 0 ? refused('over_allocated', over) : ok(undefined);
}
