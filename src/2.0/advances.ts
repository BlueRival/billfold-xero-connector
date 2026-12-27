// Reads overpayments and prepayments as payments. Each has its own endpoint, and an id that says so.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/overpayments
// - https://developer.xero.com/documentation/api/accounting/prepayments
// Both take page and If-Modified-Since (UK demo company, 2026-12-26).

import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import {
  OverpaymentSource,
  PrepaymentSource,
  advanceFrom,
} from './map/advance';
import type { Kind } from './map/payment';
import { Pagination, readById } from './reads';
import type { Listed, Listing } from './reads';

/** One endpoint, and the first part of the ids of its records. */
interface Source {
  readonly prefix: string;
  readonly path: string;
  readonly schemaOf: <R>(kind: Kind<R>) => z.ZodType<Listed<R>>;
}

const OVERPAYMENTS: Source = {
  prefix: 'overpayment',
  path: 'Overpayments',
  schemaOf: kind =>
    z
      .object({
        Overpayments: z.array(OverpaymentSource),
        pagination: Pagination,
      })
      .transform(({ Overpayments: found, pagination }) => ({
        records: found.map(source =>
          advanceFrom(`overpayment:${source.OverpaymentID}`, source, kind),
        ),
        pageCount: pagination?.pageCount,
      })),
};

const PREPAYMENTS: Source = {
  prefix: 'prepayment',
  path: 'Prepayments',
  schemaOf: kind =>
    z
      .object({
        Prepayments: z.array(PrepaymentSource),
        pagination: Pagination,
      })
      .transform(({ Prepayments: found, pagination }) => ({
        records: found.map(source =>
          advanceFrom(`prepayment:${source.PrepaymentID}`, source, kind),
        ),
        pageCount: pagination?.pageCount,
      })),
};

const SOURCES = [OVERPAYMENTS, PREPAYMENTS];

/** The lists of both, with what the lists of payments have in common. */
export const advanceListings = <R extends { readonly status: string }>(
  common: Omit<Listing<R>, 'path' | 'schema'>,
  kind: Kind<R>,
): readonly Listing<R>[] =>
  SOURCES.map(({ path, schemaOf }) => ({
    ...common,
    path,
    schema: schemaOf(kind),
  }));

/** Reads the overpayment or prepayment that the id names, or nothing when it names neither. */
export async function readAdvance<R>(
  ctx: CallContext,
  id: string,
  { operation, kind }: { readonly operation: string; readonly kind: Kind<R> },
): Promise<Result<R> | undefined> {
  const source = SOURCES.find(({ prefix }) => id.startsWith(`${prefix}:`));
  if (source === undefined) {
    return undefined;
  }
  const inner = id.slice(source.prefix.length + 1);
  const schema = source.schemaOf(kind);
  return await readById(ctx, [source.path, inner], { operation, schema });
}
