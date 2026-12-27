// Tracking categories and their options to unified ones.
// Written from https://developer.xero.com/documentation/api/accounting/trackingcategories

import {
  TrackingCategory as UnifiedCategory,
  TrackingOption as UnifiedOption,
} from '@billfold/server';
import type { RecordStatus } from '@billfold/server';
import { z } from 'zod';
import type { Listed } from '../reads';
import { LEFT_OUT, statusOf } from './common';
import type { Mapped } from './common';

export const Option = z.object({
  TrackingOptionID: z.string(),
  Name: z.string(),
  Status: z.string(),
});

export const Category = z.object({
  TrackingCategoryID: z.string(),
  Name: z.string(),
  Status: z.string(),
  Options: z.array(Option).readonly().optional(),
});
export type Category = z.infer<typeof Category>;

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

export const Categories: z.ZodType<Listed<UnifiedCategory>> = z
  .object({ TrackingCategories: z.array(Category) })
  .transform(({ TrackingCategories }) => ({
    records: TrackingCategories.map(categoryFrom),
  }));
