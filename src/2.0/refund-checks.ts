// Checks what a refund pays back before anything is written.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/creditnotes, .../overpayments and
//   .../prepayments (Type, Contact, CurrencyCode, RemainingCredit)
// - https://developer.xero.com/documentation/api/accounting/payments (the identifier objects)
// Xero takes the contact and the currency from what is paid back, so it is read first and a mismatch
// is refused in unified terms.

import { toMinorUnits } from '@billfold/server';
import type { BillfoldError } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import type { Body } from './map/body';
import { LEFT_OUT } from './map/common';
import type { RefundWrite } from './map/payment-body';
import { readById } from './reads';
import type { Listed } from './reads';

type Issue = NonNullable<BillfoldError['issues']>[number];

/** What is paid back: where it is read, and how a payment names it. */
export interface Credit {
  readonly path: string;
  readonly id: string;
  readonly target: Body;
}

const DOCUMENT_ID = 'allocations.0.documentId';
const NOTHING_LEFT =
  'Only a credit, or a payment that was not for a document, can be paid back.';
const NOT_THERE = 'No record of this type has this id.';
const OTHER_CONTACT = 'This is not the contact of the record.';
const OTHER_CURRENCY = 'This is not the currency of the record.';
const OVER = 'This is more than what is left of the record.';

const refused = (
  issues: readonly Issue[],
  reason: 'other' | 'over_allocated' = 'other',
) => err(createError('rejected', { reason, issues }));

/** What came in or went out in advance, by the first part of its id. */
const ADVANCES = new Map<string, (id: string) => Omit<Credit, 'id'>>([
  [
    'overpayment',
    id => ({
      path: 'Overpayments',
      target: { Overpayment: { OverpaymentID: id } },
    }),
  ],
  [
    'prepayment',
    id => ({
      path: 'Prepayments',
      target: { Prepayment: { PrepaymentID: id } },
    }),
  ],
]);

/** What an allocation of a refund names, or a refusal of a payment that has nothing to pay back. */
export function creditOf({
  documentType,
  documentId,
}: RefundWrite['allocations'][number]): Result<Credit> {
  if (documentType === 'credit_note' || documentType === 'vendor_credit') {
    const target = { CreditNote: { CreditNoteID: documentId } };
    return ok({ path: 'CreditNotes', id: documentId, target });
  }
  const colon = documentId.indexOf(':');
  const id = documentId.slice(colon + 1);
  const advance = ADVANCES.get(documentId.slice(0, Math.max(colon, 0)))?.(id);
  return advance === undefined
    ? refused([{ path: DOCUMENT_ID, message: NOTHING_LEFT }])
    : ok({ ...advance, id });
}

const Left = z.object({
  Type: z.string(),
  Contact: z.object({ ContactID: z.string() }),
  CurrencyCode: z.string(),
  RemainingCredit: z.number(),
});
type Left = z.infer<typeof Left>;

/** The types of what is owed to a customer, and of what a vendor owes. */
const TYPES = {
  AR: [
    'ACCRECCREDIT',
    'RECEIVE-OVERPAYMENT',
    'AROVERPAYMENT',
    'RECEIVE-PREPAYMENT',
    'ARPREPAYMENT',
  ],
  AP: [
    'ACCPAYCREDIT',
    'SPEND-OVERPAYMENT',
    'APOVERPAYMENT',
    'SPEND-PREPAYMENT',
    'APPREPAYMENT',
  ],
} as const;

// The answer holds the list of the endpoint that was asked.
const Answer = z.union([
  z.object({ CreditNotes: z.array(Left) }).transform(one => one.CreditNotes),
  z.object({ Overpayments: z.array(Left) }).transform(one => one.Overpayments),
  z.object({ Prepayments: z.array(Left) }).transform(one => one.Prepayments),
]);

const answerOf = (prefix: keyof typeof TYPES): z.ZodType<Listed<Left>> => {
  const types: readonly string[] = TYPES[prefix];
  return Answer.transform(found => ({
    records: found.map(one => (types.includes(one.Type) ? one : LEFT_OUT)),
  }));
};

/** The refusal of a refund that does not fit what it pays back. */
function compare(input: RefundWrite, there: Left): Result<void> {
  const mismatch = [
    ...(there.Contact.ContactID === input.contactId
      ? []
      : [{ path: 'contactId', message: OTHER_CONTACT }]),
    ...(there.CurrencyCode === input.currency
      ? []
      : [{ path: 'currency', message: OTHER_CURRENCY }]),
  ];
  if (mismatch.length > 0) {
    return refused(mismatch);
  }
  const left = toMinorUnits(String(there.RemainingCredit), input.currency);
  return left.ok && input.amount > left.value
    ? refused(
        [{ path: 'allocations.0.amount', message: OVER }],
        'over_allocated',
      )
    : ok(undefined);
}

/** Reads what a refund pays back, and refuses one that does not fit it. */
export async function checkLeft(
  ctx: CallContext,
  [operation, prefix]: readonly [string, keyof typeof TYPES],
  { credit, input }: { readonly credit: Credit; readonly input: RefundWrite },
): Promise<Result<void>> {
  const found = await readById(ctx, [credit.path, credit.id], {
    operation,
    schema: answerOf(prefix),
  });
  if (found.ok) {
    return compare(input, found.value);
  }
  return found.error.code === 'not_found'
    ? refused([{ path: DOCUMENT_ID, message: NOT_THERE }])
    : found;
}
