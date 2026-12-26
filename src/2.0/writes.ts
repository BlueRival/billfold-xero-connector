// Sends one write of a setup record, and reads the record it answers.

import type { CallContext, Result } from '@billfold/server/connector';
import { ok } from '@billfold/server/connector';
import type { z } from 'zod';
import { recordOf } from './reads';
import type { Listed } from './reads';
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
