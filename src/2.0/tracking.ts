// Reads tracking categories and their options.
// Written from https://developer.xero.com/documentation/api/accounting/trackingcategories
// Xero's tracking categories have no kind, so each is custom. Options have no endpoint of their
// own: they come inside their category. An option of an archived category is archived too, so a
// list that leaves archived records out leaves it out as well. Tracking has no times.

import {
  TrackingCategory as UnifiedCategory,
  TrackingOption as UnifiedOption,
} from '@billfold/server';
import type { RecordStatus } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, statusOf } from './map/common';
import type { Mapped } from './map/common';
import { listOf, readById } from './reads';
import type { Listed, Listing } from './reads';

const Option = z.object({
  TrackingOptionID: z.string(),
  Name: z.string(),
  Status: z.string(),
});

const Category = z.object({
  TrackingCategoryID: z.string(),
  Name: z.string(),
  Status: z.string(),
  Options: z.array(Option).readonly().optional(),
});
type Category = z.infer<typeof Category>;

/** The unified category, left out when its status has no unified equivalent. */
export function categoryFrom(category: Category): Mapped<UnifiedCategory> {
  const status = statusOf(category.Status);
  return status === undefined
    ? LEFT_OUT
    : UnifiedCategory.safeParse({
        id: category.TrackingCategoryID,
        status,
        name: category.Name,
        kind: 'custom',
      }).data;
}

/** An option is archived with its category. */
function archivedWith(
  category: RecordStatus,
  option: RecordStatus | undefined,
): RecordStatus | undefined {
  if (option === undefined) {
    return undefined;
  }
  return category === 'archived' ? category : option;
}

/** The unified options of a category, each left out when its status has no unified equivalent. */
export function optionsFrom(
  category: Category,
): readonly Mapped<UnifiedOption>[] {
  const categoryStatus = statusOf(category.Status);
  return (category.Options ?? []).map(option => {
    const status =
      categoryStatus === undefined
        ? undefined
        : archivedWith(categoryStatus, statusOf(option.Status));
    return status === undefined
      ? LEFT_OUT
      : UnifiedOption.safeParse({
          id: option.TrackingOptionID,
          status,
          categoryId: category.TrackingCategoryID,
          name: option.Name,
        }).data;
  });
}

const Categories: z.ZodType<Listed<UnifiedCategory>> = z
  .object({ TrackingCategories: z.array(Category) })
  .transform(({ TrackingCategories }) => ({
    records: TrackingCategories.map(categoryFrom),
  }));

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
};
