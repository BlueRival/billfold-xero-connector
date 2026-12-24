import { RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { items } from '../../../../connectors/xero/src/2.0/item';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the Accounts and Items answers of a sandbox call, 2026-12-20, with invented values.
const ACCOUNTS = {
  Accounts: [
    { AccountID: 'a1000000-0000-4000-8000-000000000002', Code: '200' },
    { AccountID: 'a1000000-0000-4000-8000-000000000004', Code: '310' },
    { AccountID: 'a1000000-0000-4000-8000-000000000009', Code: '' },
    { AccountID: 'a1000000-0000-4000-8000-000000000010' },
  ],
};
const ID = 'b1000000-0000-4000-8000-000000000001';
const item = (fields: Readonly<Record<string, JsonValue>>) => ({
  ItemID: ID,
  Code: 'BREAD-1',
  UpdatedDateUTC: '/Date(1767225600000+0000)/',
  ...fields,
});

const list = async (
  records: readonly JsonValue[],
  accounts: JsonValue = ACCOUNTS,
  status = 200,
) => {
  const { http, sent } = mockHttp([
    reply(accounts, status),
    reply({ Items: [...records] }),
  ]);
  if (items.list === undefined) {
    throw new Error('The adapter has no list of items.');
  }
  const found = await items.list(callContext(http), {});
  return { found, sent, first: found.ok ? found.value.items[0] : undefined };
};

describe('the items of a Xero organisation', () => {
  it('turns account codes into ids, with the cost of goods account for a tracked item', async () => {
    const { first, sent } = await list([
      item({
        Name: 'Sourdough Loaf',
        Description: 'A loaf.',
        PurchaseDescription: 'Flour',
        IsTrackedAsInventory: true,
        QuantityOnHand: 12,
        SalesDetails: { UnitPrice: 6.5, AccountCode: '200', TaxType: 'OUTPUT' },
        PurchaseDetails: {
          UnitPrice: 2.25,
          COGSAccountCode: '310',
          TaxType: 'INPUT',
        },
      }),
    ]);
    expect(sent.map(({ operation }) => operation)).toEqual([
      'item.accounts',
      'item.list',
    ]);
    expect(first).toEqual({
      id: ID,
      updatedAt: '2026-01-01T00:00:00.000Z',
      status: 'active',
      name: 'Sourdough Loaf',
      code: 'BREAD-1',
      description: 'A loaf.',
      type: 'inventory',
      sales: {
        unitPrice: '6.5',
        accountId: 'a1000000-0000-4000-8000-000000000002',
        taxRateId: 'OUTPUT',
        description: 'A loaf.',
      },
      purchase: {
        unitPrice: '2.25',
        accountId: 'a1000000-0000-4000-8000-000000000004',
        taxRateId: 'INPUT',
        description: 'Flour',
      },
      quantityOnHand: '12',
    });
  });

  it('names an item by its code when it has no name, and leaves out sides it does not use', async () => {
    const { first } = await list([
      item({
        IsSold: false,
        IsPurchased: false,
        QuantityOnHand: 3,
        SalesDetails: { UnitPrice: 1 },
        PurchaseDetails: { UnitPrice: 1 },
      }),
    ]);
    // An untracked item has no quantity on hand.
    expect(first).toEqual({
      id: ID,
      updatedAt: '2026-01-01T00:00:00.000Z',
      status: 'active',
      name: 'BREAD-1',
      code: 'BREAD-1',
      type: 'non_inventory',
    });
  });

  it('leaves out an empty side and an account code it does not know', async () => {
    const { first } = await list([
      item({ SalesDetails: { AccountCode: '999' } }),
    ]);
    expect(first).not.toHaveProperty('sales');
    expect(first).not.toHaveProperty('purchase');
  });

  it('passes on a refusal of the accounts it needs, without reading the items', async () => {
    const { found, sent } = await list([], {}, 403);
    expect(found.ok).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

const get = async (status = 200) => {
  const { http, sent } = mockHttp([
    reply(ACCOUNTS, status),
    reply({ Items: [item({ Name: 'Delivery' })] }),
  ]);
  if (items.get === undefined) {
    throw new Error('The adapter has no read of an item.');
  }
  return {
    found: await items.get(callContext(http), RemoteId.parse(ID)),
    sent,
  };
};

describe('one item of a Xero organisation', () => {
  it('reads the item by its id', async () => {
    const { found, sent } = await get();
    expect(sent[1]?.url).toBe(`https://api.xero.com/api.xro/2.0/Items/${ID}`);
    expect(found.ok && found.value.name).toBe('Delivery');
  });

  it('passes on a refusal of the accounts it needs', async () => {
    const { found, sent } = await get(403);
    expect(found.ok).toBe(false);
    expect(sent).toHaveLength(1);
  });
});
