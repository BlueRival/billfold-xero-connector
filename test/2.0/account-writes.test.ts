import { AccountCreate, AccountUpdate, RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { accounts } from '../../src/2.0/account';
import { callContext, mockHttp, reply } from '../mock';

const ID = 'a1000000-0000-4000-8000-000000000001';

// Shaped as the Accounts answers of the demo company, 2026-12-26, with invented values.
const saved = (fields: Readonly<Record<string, JsonValue>> = {}) =>
  reply({
    Accounts: [
      {
        AccountID: ID,
        Code: '429',
        Name: 'Workshop',
        Status: 'ACTIVE',
        Type: 'OVERHEADS',
        TaxType: 'INPUT',
        ...fields,
      },
    ],
  });
const REFUSED = reply({ Type: 'ValidationException', Elements: [] }, 400);

const change = async (
  changes: object,
  answers: Parameters<typeof mockHttp>[0],
) => {
  const { http, sent } = mockHttp(answers);
  if (accounts.update === undefined) {
    throw new Error('The adapter cannot change accounts.');
  }
  const input = AccountUpdate.parse(changes);
  const id = RemoteId.parse(ID);
  const found = await accounts.update(callContext(http), id, input, {});
  return {
    found,
    bodies: sent.flatMap(({ body }) =>
      body?.kind === 'json' ? [body.value] : [],
    ),
  };
};

describe('changing a Xero account', () => {
  it('sends the fields first, and then archives', async () => {
    const { found, bodies } = await change(
      { name: 'Studio', status: 'archived' },
      [saved(), saved(), saved({ Name: 'Studio', Status: 'ARCHIVED' })],
    );
    expect(bodies).toEqual([{ Name: 'Studio' }, { Status: 'ARCHIVED' }]);
    expect(found.ok && found.value.status).toBe('archived');
  });

  it('brings an archived account back before it changes it', async () => {
    const { bodies } = await change({ name: 'Studio', status: 'active' }, [
      saved({ Status: 'ARCHIVED' }),
      saved(),
      saved(),
    ]);
    expect(bodies).toEqual([{ Status: 'ACTIVE' }, { Name: 'Studio' }]);
  });

  // OVERHEADS and EXPENSE are both an expense.
  it('sends nothing for a type and a status that stay', async () => {
    const { found, bodies } = await change(
      { type: 'expense', status: 'active' },
      [saved()],
    );
    expect(bodies).toEqual([]);
    expect(found.ok && found.value.name).toBe('Workshop');
  });

  it('does not archive when the fields are refused', async () => {
    const { found, bodies } = await change(
      { type: 'income', status: 'archived' },
      [saved(), REFUSED],
    );
    expect(bodies).toEqual([{ Type: 'REVENUE' }]);
    expect(found.ok || found.error.code).toBe('rejected');
  });

  it('sends nothing when the account is not there', async () => {
    const { found, bodies } = await change({ name: 'Studio' }, [
      reply({}, 404),
    ]);
    expect(bodies).toEqual([]);
    expect(found.ok || found.error.code).toBe('not_found');
  });

  it('refuses a tax rate that is not there at its field', async () => {
    const { found, bodies } = await change({ taxRateId: 'NOPE' }, [
      saved(),
      reply({}, 404),
    ]);
    expect(bodies).toEqual([]);
    expect(found.ok || found.error.issues).toMatchObject([
      { path: 'taxRateId' },
    ]);
  });
});

describe('creating a Xero account', () => {
  it('refuses a tax rate that is not there, and creates nothing', async () => {
    const { http, sent } = mockHttp([reply({}, 404)]);
    const input = AccountCreate.parse({
      name: 'Studio',
      code: '430',
      type: 'expense',
      taxRateId: 'NOPE',
    });
    const found = await accounts.create?.(callContext(http), input, {});
    expect(sent).toHaveLength(1);
    expect(found).toMatchObject({ error: { code: 'rejected' } });
  });
});
