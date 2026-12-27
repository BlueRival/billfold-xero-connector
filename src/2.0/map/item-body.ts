// The unified fields of an item to the body of a write, and what Xero would lose of them.
// Written from https://developer.xero.com/documentation/api/accounting/items
// Demo company, 2026-12-26:
// - Every write needs the Code, a change of something else too.
// - A price is rounded to 4 decimal places with unitdp=4, and to 2 without it, with no error.
// - SalesDetails sent for an item with IsSold false are dropped with no error, unless IsSold true
//   comes with them.
// - The purchase account of a tracked item is its COGSAccountCode: an AccountCode is dropped with
//   no error.

import type { ItemUpdate } from '@billfold/server';
import { given, numberOf } from './body';
import type { Body } from './body';

/** How an item is sold or bought. */
type Side = NonNullable<ItemUpdate['sales']>;

/** What the body needs besides the fields. */
export interface Known {
  /** The code the item has, when it is there. */
  readonly code?: string | undefined;
  /** Whether Xero counts the item. */
  readonly isTracked: boolean;
  /** The code of an account that is known to have one. */
  readonly codeOf: (accountId: string) => string | undefined;
}

/** A side that is given is one that the item is used for. */
function sideTo(
  side: Side | undefined,
  [used, details, account]: readonly [string, string, string],
  { codeOf }: Known,
): Body {
  if (side === undefined) {
    return {};
  }
  const { unitPrice, accountId, taxRateId } = side;
  const values = given({
    UnitPrice: numberOf(unitPrice),
    [account]: accountId === undefined ? undefined : codeOf(accountId),
    TaxType: taxRateId,
  });
  return { [used]: true, [details]: values };
}

const SALES = ['IsSold', 'SalesDetails', 'AccountCode'] as const;
const PURCHASE = ['IsPurchased', 'PurchaseDetails'] as const;

/** Whether the item has a description, which only an item that is sold has. */
const isDescribed = ({ description = '' }: ItemUpdate): boolean =>
  description !== '';

/** The fields given, under their Xero names. */
export function itemBody(fields: ItemUpdate, known: Known): Body {
  const { name, code = known.code, description, sales, purchase } = fields;
  const bought = known.isTracked ? 'COGSAccountCode' : 'AccountCode';
  return {
    ...given({
      Code: code,
      Name: name,
      Description: description,
      PurchaseDescription: purchase?.description,
    }),
    ...(isDescribed(fields) ? { IsSold: true } : {}),
    ...sideTo(sales, SALES, known),
    ...sideTo(purchase, [...PURCHASE, bought], known),
  };
}

/** The side that a new item is not used for, when it has the other. Xero would offer it for both. */
export function unusedOf(fields: ItemUpdate): Body {
  const { sales, purchase } = fields;
  if (sales === undefined) {
    return purchase === undefined || isDescribed(fields)
      ? {}
      : { IsSold: false };
  }
  return purchase === undefined ? { IsPurchased: false } : {};
}
