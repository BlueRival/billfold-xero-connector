import { ItemCreate, ItemUpdate, RemoteId } from '@billfold/server';
import type { HttpRequest, JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { items } from '../../src/2.0/item';
import { callContext, mockHttp, reply } from '../mock';

const ID = 'b1000000-0000-4000-8000-000000000001';
const SALES = 'a1000000-0000-4000-8000-000000000002';
const COSTS = 'a1000000-0000-4000-8000-000000000004';
const UNCODED = 'a1000000-0000-4000-8000-000000000009';

// Shaped as the answers of the demo company, 2026-12-26, with invented values.
const ACCOUNTS = reply({
  Accounts: [
    { AccountID: SALES, Code: '200' },
    { AccountID: COSTS, Code: '310' },
    { AccountID: UNCODED, Code: '' },
  ],
});
const saved = (fields: Readonly<Record<string, JsonValue>> = {}) =>
  reply({
    Items: [{ ItemID: ID, Code: 'BAG-1', Name: 'Bag', ...fields }],
  });

const bodies = (sent: readonly HttpRequest[]) =>
  sent.flatMap(({ body }) => (body?.kind === 'json' ? [body.value] : []));
type Answers = Parameters<typeof mockHttp>[0];

const create = async (fields: object, answers: Answers) => {
  const { http, sent } = mockHttp(answers);
  if (items.create === undefined) {
    throw new Error('The adapter cannot create items.');
  }
  const input = ItemCreate.parse({
    name: 'Bag',
    code: 'BAG-1',
    type: 'non_inventory',
    ...fields,
  });
  const found = await items.create(callContext(http), input, {});
  return { found, sent, bodies: bodies(sent) };
};
const change = async (fields: object, answers: Answers) => {
  const { http, sent } = mockHttp(answers);
  if (items.update === undefined) {
    throw new Error('The adapter cannot change items.');
  }
  const input = ItemUpdate.parse(fields);
  const id = RemoteId.parse(ID);
  const found = await items.update(callContext(http), id, input, {});
  return { found, sent, bodies: bodies(sent) };
};
const pathsOf = ({
  found,
}: Readonly<Pick<Awaited<ReturnType<typeof change>>, 'found'>>) =>
  found.ok ? [] : (found.error.issues ?? []).map(({ path }) => path);

describe('creating a Xero item', () => {
  it.each([
    [
      'only sold',
      { sales: { unitPrice: '5' } },
      {
        IsSold: true,
        IsPurchased: false,
        SalesDetails: { UnitPrice: 5 },
      },
    ],
    [
      'only bought',
      { purchase: { accountId: COSTS } },
      {
        IsSold: false,
        IsPurchased: true,
        PurchaseDetails: { AccountCode: '310' },
      },
    ],
    [
      'bought, with a description of its own',
      { purchase: {}, description: 'A bag.' },
      {
        IsSold: true,
        IsPurchased: true,
        Description: 'A bag.',
        PurchaseDetails: {},
      },
    ],
    ['neither', {}, {}],
  ])('makes one that is %s', async (_name, fields, wanted) => {
    const made = await create(fields, [ACCOUNTS, saved()]);
    expect(made.bodies).toEqual([{ Code: 'BAG-1', Name: 'Bag', ...wanted }]);
    expect(made.sent[1]).toMatchObject({
      method: 'PUT',
      query: { unitdp: '4' },
    });
  });

  // Xero rounds the price, and answers an account it does not know without naming the field.
  it('refuses a price it would round and an account with no code', async () => {
    const made = await create(
      {
        sales: { unitPrice: '1.23456', accountId: UNCODED },
        purchase: { unitPrice: '1.23450' },
      },
      [ACCOUNTS],
    );
    expect(pathsOf(made)).toEqual(['sales.unitPrice', 'sales.accountId']);
    expect(made.bodies).toEqual([]);
  });

  it('refuses a tax rate that is not there at its field', async () => {
    const answers = [ACCOUNTS, reply({}, 404)];
    const made = await create({ purchase: { taxRateId: 'NOPE' } }, answers);
    expect(pathsOf(made)).toEqual(['purchase.taxRateId']);
    expect(made.bodies).toEqual([]);
  });
});

describe('changing a Xero item', () => {
  // Every write needs the code.
  it('sends the code it has with a change of something else', async () => {
    const { bodies: sent, found } = await change({ name: 'Sack' }, [
      saved(),
      ACCOUNTS,
      saved({ Name: 'Sack' }),
    ]);
    expect(sent).toEqual([{ Code: 'BAG-1', Name: 'Sack' }]);
    expect(found.ok && found.value.name).toBe('Sack');
  });

  it('names the purchase account of a tracked item as its cost of goods', async () => {
    const { bodies: sent } = await change(
      { purchase: { accountId: COSTS }, description: '' },
      [saved({ IsTrackedAsInventory: true }), ACCOUNTS, saved()],
    );
    expect(sent).toEqual([
      {
        Code: 'BAG-1',
        Description: '',
        IsPurchased: true,
        PurchaseDetails: { COGSAccountCode: '310' },
      },
    ]);
  });

  // Xero would make a new item.
  it('sends nothing when the item is not there', async () => {
    const { bodies: sent, found } = await change({ name: 'Sack' }, [
      reply({}, 404),
    ]);
    expect(sent).toEqual([]);
    expect(found.ok || found.error.code).toBe('not_found');
  });

  it('leaves the code to Xero when the item shows none', async () => {
    const { bodies: sent } = await change({ name: 'Sack' }, [
      saved({ Code: null }),
      ACCOUNTS,
      saved(),
    ]);
    expect(sent).toEqual([{ Name: 'Sack' }]);
  });

  it('passes on a failure to read the accounts, and sends nothing', async () => {
    const answers = [saved(), reply({}, 403)];
    const { bodies: sent, found } = await change({ name: 'Sack' }, answers);
    expect(sent).toEqual([]);
    expect(found.ok || found.error.code).toBe('permission_denied');
  });

  it('passes on a failure to read the accounts for a new item', async () => {
    const { found } = await create({}, [reply({}, 403)]);
    expect(found.ok || found.error.code).toBe('permission_denied');
  });
});
