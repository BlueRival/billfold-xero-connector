// What every body of a write needs.

import type { JsonValue } from '@billfold/server/connector';

export type Body = { readonly [key: string]: JsonValue };

/** The elements that have a value: one left out keeps the value there. */
export const given = (
  pairs: Readonly<Record<string, JsonValue | undefined>>,
): Body =>
  Object.fromEntries(
    Object.entries(pairs).flatMap(([name, value]): [string, JsonValue][] =>
      value === undefined ? [] : [[name, value]],
    ),
  );

export const numberOf = (value: string | undefined): number | undefined =>
  value === undefined ? undefined : Number(value);
