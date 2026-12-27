// Reads tracking categories and their options. The writes are in ./tracking-writes.
// Written from https://developer.xero.com/documentation/api/accounting/trackingcategories
// Xero's tracking categories have no kind, so each is custom. Options have no endpoint of their
// own: they come inside their category. An option of an archived category is archived too, so a
// list that leaves archived records out leaves it out as well. Tracking has no times.

import type { TrackingOption as UnifiedOption } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { Categories, Category, optionsFrom } from './map/tracking-setup';
import { listOf, readById } from './reads';
import type { Listed, Listing } from './reads';
import { categoryWrites, optionWrites } from './tracking-writes';

const Options: z.ZodType<Listed<UnifiedOption>> = z
  .object({ TrackingCategories: z.array(Category) })
  .transform(({ TrackingCategories }) => ({
    records: TrackingCategories.flatMap(optionsFrom),
  }));

const FROM_CATEGORIES = {
  path: 'TrackingCategories',
  paged: false,
  archived: true,
  changes: false,
} as const;

export const categories: HandlerOf<'tracking_category'> = {
  list: listOf({
    ...FROM_CATEGORIES,
    operation: 'tracking_category.list',
    schema: Categories,
  }),
  get: async (ctx, id) =>
    await readById(ctx, ['TrackingCategories', id], {
      operation: 'tracking_category.get',
      schema: Categories,
    }),
  ...categoryWrites,
};

const OPTIONS: Listing<UnifiedOption> = {
  ...FROM_CATEGORIES,
  operation: 'tracking_option.list',
  schema: Options,
};

export const options: HandlerOf<'tracking_option'> = {
  list: listOf(OPTIONS),
  // An option is found in the list of every category, archived ones included.
  get: async (ctx, id) => {
    const found = await listOf({
      ...OPTIONS,
      operation: 'tracking_option.get',
    })(ctx, {
      includeArchived: true,
    });
    const option = found.ok
      ? found.value.items.find(one => one.id === id)
      : undefined;
    if (!found.ok) {
      return found;
    }
    return option === undefined ? err(createError('not_found')) : ok(option);
  },
  ...optionWrites,
};
