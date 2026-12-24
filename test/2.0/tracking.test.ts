import { RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  categories,
  options,
} from '../../../../connectors/xero/src/2.0/tracking';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the TrackingCategories answer of a sandbox call, 2026-12-20, with invented values.
const option = (n: number, Status = 'ACTIVE') => ({
  TrackingOptionID: `d2000000-0000-4000-8000-00000000000${String(n)}`,
  Name: `Option ${String(n)}`,
  Status,
});
const category = (
  n: number,
  Status: string,
  Options: readonly JsonValue[],
) => ({
  TrackingCategoryID: `d1000000-0000-4000-8000-00000000000${String(n)}`,
  Name: `Category ${String(n)}`,
  Status,
  Options: [...Options],
});
const BODY = {
  TrackingCategories: [
    category(1, 'ACTIVE', [
      option(1),
      option(2, 'ARCHIVED'),
      option(3, 'DELETED'),
    ]),
    category(2, 'ARCHIVED', [option(4)]),
    category(3, 'DELETED', [option(5)]),
  ],
};

const listOptions = async (body: JsonValue = BODY) => {
  const { http } = mockHttp([reply(body)]);
  if (options.list === undefined) {
    throw new Error('The adapter has no list of tracking options.');
  }
  return await options.list(callContext(http), { includeArchived: true });
};

const getOption = async (id: string, status = 200) => {
  const { http, sent } = mockHttp([reply(BODY, status)]);
  if (options.get === undefined) {
    throw new Error('The adapter has no read of a tracking option.');
  }
  return {
    found: await options.get(callContext(http), RemoteId.parse(id)),
    sent,
  };
};

describe('the tracking options of a Xero organisation', () => {
  it('archives the options of an archived category and leaves out deleted ones', async () => {
    const found = await listOptions();
    expect(
      found.ok &&
        found.value.items.map(({ id, status }) => [id.slice(-1), status]),
    ).toEqual([
      ['1', 'active'],
      ['2', 'archived'],
      ['4', 'archived'],
    ]);
  });

  it('names the category of each option, and reads a category with no options', async () => {
    const found = await listOptions({
      TrackingCategories: [
        {
          TrackingCategoryID: 'd1000000-0000-4000-8000-000000000009',
          Name: 'Empty',
          Status: 'ACTIVE',
        },
        ...BODY.TrackingCategories,
      ],
    });
    expect(found.ok && found.value.items[0]).toEqual({
      id: 'd2000000-0000-4000-8000-000000000001',
      status: 'active',
      categoryId: 'd1000000-0000-4000-8000-000000000001',
      name: 'Option 1',
    });
  });

  it('reads one option from the list of every category, archived ones included', async () => {
    const { found, sent } = await getOption(
      'd2000000-0000-4000-8000-000000000004',
    );
    expect(sent[0]?.query).toEqual({ includeArchived: 'true' });
    expect(sent[0]?.operation).toBe('tracking_option.get');
    expect(found.ok && found.value.status).toBe('archived');
  });

  it('finds nothing for an option that is not there or was deleted', async () => {
    const { found } = await getOption('d2000000-0000-4000-8000-000000000005');
    expect(found.ok ? undefined : found.error.code).toBe('not_found');
  });

  it('passes on a refusal from Xero', async () => {
    const { found } = await getOption(
      'd2000000-0000-4000-8000-000000000001',
      403,
    );
    expect(found.ok ? undefined : found.error.code).not.toBe('not_found');
    expect(found.ok).toBe(false);
  });
});

describe('the tracking categories of a Xero organisation', () => {
  it('lists categories as custom ones and leaves out deleted ones', async () => {
    const { http } = mockHttp([reply(BODY)]);
    if (categories.list === undefined) {
      throw new Error('The adapter has no list of tracking categories.');
    }
    const found = await categories.list(callContext(http), {
      includeArchived: true,
    });
    expect(found.ok && found.value.items).toEqual([
      {
        id: 'd1000000-0000-4000-8000-000000000001',
        status: 'active',
        name: 'Category 1',
        kind: 'custom',
      },
      {
        id: 'd1000000-0000-4000-8000-000000000002',
        status: 'archived',
        name: 'Category 2',
        kind: 'custom',
      },
    ]);
  });
});
