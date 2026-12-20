// Maps the tracking of a line from Xero.
// Written from https://developer.xero.com/documentation/api/accounting/trackingcategories and the
// TrackingCategory schema of https://github.com/XeroAPI/Xero-OpenAPI, xero_accounting.yaml. A list
// names a line's tracking option by its name; the id then comes from the tracking categories.

import { z } from 'zod';

export const Tracking = z.object({
  TrackingCategoryID: z.string(),
  TrackingOptionID: z.string().optional(),
  Option: z.string().optional(),
});
/** A line's tracking, which a list gives with the option's name and no option id. */
export type Tracking = z.infer<typeof Tracking>;

/** The id of a tracking option, from its category and the name a list gives it. */
export type OptionOf = (tracking: Tracking) => string | undefined;

/** The unified tracking of a line. optionOf is undefined when every tracking names its id. */
export const trackingFrom = (
  tracking: readonly Tracking[] | undefined,
  optionOf: OptionOf | undefined,
): readonly object[] =>
  (tracking ?? []).map(one => ({
    categoryId: one.TrackingCategoryID,
    optionId: one.TrackingOptionID ?? optionOf?.(one),
  }));

/** Whether a tracking of these lines names its option only by its name. */
export const namesOnly = (
  lines: readonly (readonly Tracking[] | undefined)[],
): boolean =>
  lines.some(tracking =>
    (tracking ?? []).some(
      ({ TrackingOptionID }) => TrackingOptionID === undefined,
    ),
  );
