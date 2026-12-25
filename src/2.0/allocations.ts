// Uses a new credit note or vendor credit on invoices or bills.
// Written from https://developer.xero.com/documentation/api/accounting/creditnotes: "You cannot
// create and allocate a credit note in a single call"; "Credit notes must have a Status of
// AUTHORISED to be available for allocation"; PUT CreditNotes/{CreditNoteID}/Allocations with an
// Amount and an Invoice; DELETE CreditNotes/{CreditNoteID}/Allocations/{AllocationID}. The date of
// an allocation is set by Xero ("the latter of the invoice date and the credit note date").
// Sandbox, 2026-12-20: the PUT answers the allocations made, each with its AllocationID; a credit
// with an allocation cannot be voided ("This document cannot be edited as it has a payment or
// credit note allocated to it"), so an undo deletes the allocations first; the DELETE answers 200.

import { fromMinorUnits } from '@billfold/server';
import type { CreateOptions, CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import type { Body } from './map/document-body';
import { unlessSentBefore } from './create-key';
import { checkOwed } from './owed-checks';
import type { Owed } from './owed-checks';
import { deleteOf, writeOf } from './request';

/** Where a credit is used, as a create gives it. */
export interface Using {
  readonly post?: boolean | undefined;
  readonly contactId?: string | undefined;
  readonly currency: CurrencyCode;
  readonly allocations?:
    | readonly { readonly documentId: string; readonly amount: number }[]
    | undefined;
}

/** What one kind of credit is used on. */
export interface CreditKind {
  readonly object: string;
  readonly owed: Owed;
}

const Made = z.object({
  Allocations: z.array(z.object({ AllocationID: z.string() })),
});

const DRAFT =
  'A draft credit cannot be used. Post the credit, or leave out the allocations.';
const OVER = 'Together these are more than the credit.';

const refused = (
  reason: 'other' | 'over_allocated',
  issues: readonly { readonly path: string; readonly message: string }[],
) => err(createError('rejected', { reason, issues }));

/** The allocations to make once the credit is there: the sum of their amounts and their bodies. */
export interface Plan {
  readonly sum: number;
  readonly bodies: readonly Body[];
}

/** The body of one allocation, or a refusal of an unknown currency. */
function bodyOf(
  {
    documentId,
    amount,
  }: { readonly documentId: string; readonly amount: number },
  currency: CurrencyCode,
): Result<Body> {
  const value = fromMinorUnits(amount, currency);
  return value.ok
    ? ok({ Amount: Number(value.value), Invoice: { InvoiceID: documentId } })
    : value;
}

/** The body of each allocation, or a refusal of an unknown currency. */
function bodiesOf(
  allocations: NonNullable<Using['allocations']>,
  currency: CurrencyCode,
): Result<readonly Body[]> {
  const bodies: Body[] = [];
  for (const allocation of allocations) {
    const body = bodyOf(allocation, currency);
    if (!body.ok) {
      return body;
    }
    bodies.push(body.value);
  }
  return ok(bodies);
}

/** Refuses, before anything is written, allocations that cannot be made; plans the others. */
export async function planOf(
  ctx: CallContext,
  kind: CreditKind,
  { key, ...using }: Using & CreateOptions,
): Promise<Result<Plan>> {
  const allocations = using.allocations ?? [];
  if (allocations.length === 0) {
    return ok({ sum: 0, bodies: [] });
  }
  if (using.post !== true) {
    return refused('other', [{ path: 'allocations', message: DRAFT }]);
  }
  const bodies = bodiesOf(allocations, using.currency);
  if (!bodies.ok) {
    return bodies;
  }
  const checked = await checkOwed(ctx, [kind.object, kind.owed], {
    ...using,
    allocations,
  });
  const operation = `${kind.object}.create`;
  const creating = { path: 'CreditNotes', operation, key };
  const allowed = await unlessSentBefore(ctx, creating, checked);
  const sum = allocations.reduce((all, { amount }) => all + amount, 0);
  return allowed.ok ? ok({ sum, bodies: bodies.value }) : allowed;
}

/** A credit that was created, and the plan of its allocations. */
export interface Planned {
  readonly id: string;
  readonly total: number;
  readonly plan: Plan;
  /** The key the host gave the create of the credit, if it gave one. */
  readonly key?: string | undefined;
}

/** The allocations made so far, and the failure that stopped the rest, if one did. */
export interface Allocated {
  readonly made: readonly string[];
  readonly result: Result<void>;
}

/** Uses the credit on each document in turn, and stops at the first failure. */
export async function allocate(
  ctx: CallContext,
  kind: CreditKind,
  { id, total, plan, key }: Planned,
): Promise<Allocated> {
  if (plan.sum > total) {
    const issues = [{ path: 'allocations', message: OVER }];
    return { made: [], result: refused('over_allocated', issues) };
  }
  const made: string[] = [];
  for (const [index, body] of plan.bodies.entries()) {
    const request = writeOf(ctx, {
      method: 'PUT',
      path: `CreditNotes/${id}/Allocations`,
      operation: `${kind.object}.create`,
      body: { Allocations: [body] },
      // No key of a host has a dot, so none can be the same.
      key: key === undefined ? undefined : `${key}.${String(index)}`,
    });
    const answer = await ctx.http.json(request, Made);
    if (!answer.ok) {
      return { made, result: answer };
    }
    made.push(...answer.value.value.Allocations.map(a => a.AllocationID));
  }
  return { made, result: ok(undefined) };
}

/** Deletes the allocations made, and answers whether every delete was done. */
export async function unallocate(
  ctx: CallContext,
  kind: CreditKind,
  [creditId, made]: readonly [string, readonly string[]],
): Promise<boolean> {
  let done = true;
  for (const allocationId of made) {
    const request = deleteOf(ctx, {
      path: `CreditNotes/${creditId}/Allocations/${allocationId}`,
      operation: `${kind.object}.create`,
    });
    const answer = await ctx.http.text(request);
    done &&= answer.ok;
  }
  return done;
}
