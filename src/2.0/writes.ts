// Sends the writes of a setup record, and reads the record they answer.

import type { CallContext, Result } from '@billfold/server/connector';
import { ok } from '@billfold/server/connector';
import type { z } from 'zod';
import { recordOf } from './reads';
import type { Listed } from './reads';
import type { Body } from './map/body';
import { writeOf } from './request';
import type { Write } from './request';

export async function send<R>(
  ctx: CallContext,
  write: Write,
  schema: z.ZodType<Listed<R>>,
): Promise<Result<R>> {
  const found = await ctx.http.json(writeOf(ctx, write), schema);
  return recordOf(found.ok ? ok(found.value.value) : found);
}

/** Sends each step, and answers the record as the last one left it. */
export async function sendSteps<R>(
  ctx: CallContext,
  [current, steps]: readonly [R, readonly Body[]],
  {
    schema,
    ...write
  }: Omit<Write, 'method' | 'body'> & {
    readonly schema: z.ZodType<Listed<R>>;
  },
): Promise<Result<R>> {
  let record: Result<R> = ok(current);
  for (const body of steps) {
    record = await send(ctx, { ...write, method: 'POST', body }, schema);
    if (!record.ok) {
      return record;
    }
  }
  return record;
}
