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
import type { ItemUpdate } from '@billfold/server';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { createError, err, ok } from '@billfold/server/connector';
import { z } from 'zod';
import { decimal, present, timesOf } from './map/common';
import type { Mapped } from './map/common';
import { itemBody, unusedOf } from './map/item-body';
import type { Known } from './map/item-body';
import { listOf, readById } from './reads';
import type { Listed } from './reads';
import { checkTaxRates } from './references';
import { readOf } from './request';
import { send } from './writes';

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

/** An item as Xero has it. */
const Current: z.ZodType<Listed<Item>> = z
  .object({ Items: z.array(Item) })
  .transform(({ Items }) => ({ records: Items }));

const SIDES = ['sales', 'purchase'] as const;
const PRICE = /^-?\d+(?:\.\d{0,4}0*)?$/;

/** What Xero would round, and accounts that an item cannot name. */
const issuesOf = (fields: ItemUpdate, codeOf: Known['codeOf']) =>
  SIDES.flatMap(name => {
    const { unitPrice = '0', accountId } = fields[name] ?? {};
    return [
      ...(PRICE.test(unitPrice)
        ? []
        : [
            {
              path: `${name}.unitPrice`,
              message: 'A price has at most 4 decimal places.',
            },
          ]),
      ...(accountId === undefined || codeOf(accountId) !== undefined
        ? []
        : [
            {
              path: `${name}.accountId`,
              message: 'No account with a code has this id.',
            },
          ]),
    ];
  });

/** The codes of the accounts, once everything the fields name is known to be there. */
async function codesFor(
  ctx: CallContext,
  fields: ItemUpdate,
): Promise<
  Result<{ readonly codes: Codes; readonly codeOf: Known['codeOf'] }>
> {
  const codes = await codesOf(ctx);
  if (!codes.ok) {
    return codes;
  }
  const ids = new Map([...codes.value].map(([code, id]) => [id, code]));
  const codeOf = (id: string) => ids.get(id);
  const issues = issuesOf(fields, codeOf);
  if (issues.length > 0) {
    return err(createError('rejected', { reason: 'other', issues }));
  }
  const checked = await checkTaxRates(ctx, {
    'sales.taxRateId': fields.sales?.taxRateId,
    'purchase.taxRateId': fields.purchase?.taxRateId,
  });
  return checked.ok ? ok({ codes: codes.value, codeOf }) : checked;
}

// Without it a price is rounded to 2 decimal places.
const QUERY = { unitdp: '4' };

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
  create: async (ctx, input, options) => {
    const found = await codesFor(ctx, input);
    if (!found.ok) {
      return found;
    }
    const { codes, codeOf } = found.value;
    const write = {
      method: 'PUT',
      path: 'Items',
      operation: 'item.create',
      query: QUERY,
      body: {
        ...itemBody(input, { isTracked: false, codeOf }),
        ...unusedOf(input),
      },
      ...options,
    } as const;
    return await send(ctx, write, itemsOf(codes));
  },
  // A change of an item that is not there makes a new one (demo company, 2026-12-26), so the item
  // is read first.
  update: async (ctx, id, changes) => {
    const read = { operation: 'item.update', schema: Current };
    const current = await readById(ctx, ['Items', id], read);
    if (!current.ok) {
      return current;
    }
    const found = await codesFor(ctx, changes);
    if (!found.ok) {
      return found;
    }
    const { codes, codeOf } = found.value;
    const isTracked = current.value.IsTrackedAsInventory === true;
    const code = current.value.Code ?? undefined;
    const write = {
      method: 'POST',
      path: `Items/${id}`,
      operation: 'item.update',
      query: QUERY,
      body: itemBody(changes, { code, isTracked, codeOf }),
    } as const;
    return await send(ctx, write, itemsOf(codes));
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
