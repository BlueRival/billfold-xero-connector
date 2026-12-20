// Turns the names of tracking options into their ids.
// Written from https://developer.xero.com/documentation/api/accounting/trackingcategories
// (includeArchived). A list names a line's tracking option by its name and not its id, so when a
// line has no option id, one read of the tracking categories, archived ones included, turns the
// name into the id. Option names are unique within a category, ignoring case (a call against a demo
// company, 2026-12-20); a name that still matches two options is not guessed.

import { ok } from 'billfold/connector';
import type { CallContext, Result } from 'billfold/connector';
import { z } from 'zod';
import { classify } from './classify';
import type { OptionOf } from './map/tracking';
import { readOf } from './request';

const keyOf = (categoryId: string, name: string): string =>
  `${categoryId}/${name.toLowerCase()}`;

const Options: z.ZodType<OptionOf> = z
  .object({
    TrackingCategories: z.array(
      z.object({
        TrackingCategoryID: z.string(),
        Options: z
          .array(z.object({ TrackingOptionID: z.string(), Name: z.string() }))
          .optional(),
      }),
    ),
  })
  .transform(({ TrackingCategories }): OptionOf => {
    const ids = new Map<string, string | undefined>();
    for (const category of TrackingCategories) {
      for (const option of category.Options ?? []) {
        const key = keyOf(category.TrackingCategoryID, option.Name);
        // A name that matches two options names neither.
        ids.set(key, ids.has(key) ? undefined : option.TrackingOptionID);
      }
    }
    return ({ TrackingCategoryID, Option }) =>
      Option === undefined
        ? undefined
        : ids.get(keyOf(TrackingCategoryID, Option));
  });

/** The ids of tracking options by name, read only when needed. */
export async function optionsFor(
  ctx: CallContext,
  needed: boolean,
  operation: string,
): Promise<Result<OptionOf | undefined>> {
  if (!needed) {
    return ok(undefined);
  }
  const request = readOf(ctx, {
    path: 'TrackingCategories',
    operation,
    query: { includeArchived: 'true' },
  });
  const found = await ctx.http.json(request, Options, classify);
  return found.ok ? ok(found.value.value) : found;
}
