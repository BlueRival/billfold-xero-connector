// Reads items.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/items
// - https://developer.xero.com/documentation/api/accounting/accounts (an account's Code)
// Xero has no service flag: an item tracked as inventory is inventory, any other is non_inventory.
// Items have no status and no created date. An item names its accounts by Code, so one read of
// Accounts turns codes into ids. A tracked item names its purchase account as COGSAccountCode,
// like QuickBooks names cost of sales as the purchase account of an inventory item. Description is
// the sales description and PurchaseDescription the purchase description. A tax rate's id is its
// TaxType.

import { Item as UnifiedItem } from '@billfold/server';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { ok } from '@billfold/server/connector';
import { z } from 'zod';
import { decimal, present, timesOf } from './map/common';
import type { Mapped } from './map/common';
import { listOf, readById } from './reads';
import type { Listed } from './reads';
import { readOf } from './request';

const Text = z.string().nullish();

const Details = z
  .object({
    UnitPrice: z.number().optional(),
    AccountCode: Text,
    COGSAccountCode: Text,
    TaxType: Text,
  })
  .optional();
type Details = z.infer<typeof Details>;

const Item = z.object({
  ItemID: z.string(),
  Code: Text,
  Name: Text,
  Description: Text,
  PurchaseDescription: Text,
  IsSold: z.boolean().optional(),
  IsPurchased: z.boolean().optional(),
  IsTrackedAsInventory: z.boolean().optional(),
  QuantityOnHand: z.number().optional(),
  SalesDetails: Details,
  PurchaseDetails: Details,
  UpdatedDateUTC: z.string().optional(),
});
type Item = z.infer<typeof Item>;

/** Account ids by account code. */
type Codes = ReadonlyMap<string, string>;

/** The id of the account that sells or buys the item. */
function accountOf(details: Details, codes: Codes): string | undefined {
  const code = details?.AccountCode ?? details?.COGSAccountCode;
  return code === null || code === undefined ? undefined : codes.get(code);
}

function side(
  name: string,
  details: Details,
  {
    codes,
    description,
  }: { readonly codes: Codes; readonly description: string | null | undefined },
): object {
  const filled = present({
    unitPrice: decimal(details?.UnitPrice),
    accountId: accountOf(details, codes),
    taxRateId: details?.TaxType,
    description,
  });
  return Object.keys(filled).length === 0 ? {} : { [name]: filled };
}

/** The unified item, with its account codes turned into ids. */
export function itemFrom(item: Item, codes: Codes): Mapped<UnifiedItem> {
  const tracked = item.IsTrackedAsInventory === true;
  return UnifiedItem.safeParse(
    present({
      id: item.ItemID,
      ...timesOf(item),
      status: 'active',
      // An item with no name is shown by its code.
      name: item.Name ?? item.Code,
      code: item.Code,
      description: item.Description,
      type: tracked ? 'inventory' : 'non_inventory',
      ...(item.IsSold === false
        ? {}
        : side('sales', item.SalesDetails, {
            codes,
            description: item.Description,
          })),
      ...(item.IsPurchased === false
        ? {}
        : side('purchase', item.PurchaseDetails, {
            codes,
            description: item.PurchaseDescription,
          })),
      quantityOnHand: tracked ? decimal(item.QuantityOnHand) : undefined,
    }),
  ).data;
}

const AccountCodes = z
  .object({
    Accounts: z.array(z.object({ AccountID: z.string(), Code: Text })),
  })
  .transform(({ Accounts }): Codes => {
    const pairs = Accounts.flatMap(({ AccountID, Code }) =>
      Code === null || Code === undefined || Code === ''
        ? []
        : [[Code, AccountID] as const],
    );
    return new Map(pairs);
  });

async function codesOf(ctx: CallContext): Promise<Result<Codes>> {
  const request = readOf(ctx, { path: 'Accounts', operation: 'item.accounts' });
  const found = await ctx.http.json(request, AccountCodes);
  return found.ok ? ok(found.value.value) : found;
}

const itemsOf = (codes: Codes): z.ZodType<Listed<UnifiedItem>> =>
  z.object({ Items: z.array(Item) }).transform(({ Items }) => ({
    records: Items.map(one => itemFrom(one, codes)),
  }));

export const items: HandlerOf<'item'> = {
  list: async (ctx, query) => {
    const codes = await codesOf(ctx);
    return codes.ok
      ? await listOf({
          path: 'Items',
          operation: 'item.list',
          schema: itemsOf(codes.value),
          paged: false,
          archived: false,
          changes: true,
        })(ctx, query)
      : codes;
  },
  get: async (ctx, id) => {
    const codes = await codesOf(ctx);
    return codes.ok
      ? await readById(ctx, ['Items', id], {
          operation: 'item.get',
          schema: itemsOf(codes.value),
        })
      : codes;
  },
};

const Code: z.ZodType<Listed<string>> = z
  .object({ Items: z.array(z.object({ Code: z.string() })) })
  .transform(({ Items }) => ({ records: Items.map(({ Code: code }) => code) }));

/** The code of an item, which a line of a document names it by. */
export const codeOf = async (
  ctx: CallContext,
  id: string,
): Promise<Result<string>> =>
  await readById(ctx, ['Items', id], { operation: 'item.code', schema: Code });
