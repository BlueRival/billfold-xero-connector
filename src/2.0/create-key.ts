// A create that is sent again with the host's key.
// Written from https://developer.xero.com/documentation/guides/idempotent-requests/idempotency/
// Sandbox, 2026-12-25: the same request answers the first answer, also for an allocation, and also
// when the record was deleted since.

import { ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { classifyKey } from './classify';
import { writeOf } from './request';
import type { Write } from './request';

/** Where a create is sent, and the key the host gave it, if it gave one. */
export type Creating = Pick<Write, 'path' | 'operation' | 'key'>;

/** Whether a create with this key was sent before. The empty body makes nothing. */
async function wasSent(
  ctx: CallContext,
  creating: Creating,
): Promise<Result<boolean>> {
  const request = writeOf(ctx, { ...creating, method: 'PUT', body: {} });
  const answer = await ctx.http.text(request, classifyKey);
  if (answer.ok) {
    return ok(true);
  }
  return answer.error.code === 'not_found' ? ok(false) : answer;
}

/**
 * What the check of the documents found, unless this create was sent before: its first payment or
 * credit lowered what the documents owe, so the same create now looks like too much.
 */
export async function unlessSentBefore(
  ctx: CallContext,
  creating: Creating,
  checked: Result<void>,
): Promise<Result<void>> {
  if (
    checked.ok ||
    checked.error.reason !== 'over_allocated' ||
    creating.key === undefined
  ) {
    return checked;
  }
  const before = await wasSent(ctx, creating);
  if (!before.ok) {
    return before;
  }
  return before.value ? ok(undefined) : checked;
}
