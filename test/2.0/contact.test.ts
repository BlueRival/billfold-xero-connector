import { RemoteId } from '@billfold/server';
import type { ContactCreate, ContactUpdate } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { contacts } from '../../../../connectors/xero/src/2.0/contact';
import { callContext, mockHttp, reply } from '../mock';
import type { MockHttp } from '../mock';

const ID = 'c1000000-0000-4000-8000-000000000001';
const NEW = {
  name: 'Juniper Tile Works',
  isCustomer: false,
  isVendor: false,
  addresses: [],
};

// Shaped as the Contacts answer of a sandbox call, 2026-12-20, with invented values.
const contact = (fields: Readonly<Record<string, JsonValue>>) => ({
  ContactID: 'c1000000-0000-4000-8000-000000000001',
  ContactStatus: 'ACTIVE',
  Name: 'Harbor Lane Bakery',
  ...fields,
});

const first = async (records: readonly JsonValue[]) => {
  const { http } = mockHttp([reply({ Contacts: [...records] })]);
  if (contacts.list === undefined) {
    throw new Error('The adapter has no list of contacts.');
  }
  const found = await contacts.list(callContext(http), {
    includeArchived: true,
  });
  return found.ok ? found.value.items : undefined;
};

describe('the contacts of a Xero organisation', () => {
  it('leaves out a contact whose status has no unified equivalent', async () => {
    expect(await first([contact({ ContactStatus: 'GDPRREQUEST' })])).toEqual(
      [],
    );
  });

  it('joins the parts of the default phone and leaves out a phone with no number', async () => {
    const [joined, empty] =
      (await first([
        contact({
          Phones: [
            { PhoneType: 'MOBILE', PhoneNumber: '555 0199' },
            {
              PhoneType: 'DEFAULT',
              PhoneNumber: '555 0100',
              PhoneAreaCode: null,
              PhoneCountryCode: '1',
            },
          ],
        }),
        contact({
          Phones: [
            { PhoneType: 'DEFAULT', PhoneNumber: '', PhoneAreaCode: '541' },
          ],
        }),
      ])) ?? [];
    expect(joined?.phone).toBe('1 555 0100');
    expect(empty).not.toHaveProperty('phone');
  });

  it('leaves out an address of an unknown kind or with no values', async () => {
    const [found] =
      (await first([
        contact({
          Addresses: [
            { AddressType: 'OTHER', City: 'Springfield' },
            { AddressType: 'STREET', City: '' },
            { AddressType: 'DELIVERY', City: 'Springfield' },
          ],
        }),
      ])) ?? [];
    expect(found?.addresses).toEqual([
      { kind: 'shipping', city: 'Springfield' },
    ]);
  });

  it('gives the addresses in the order of their kinds', async () => {
    const [found] =
      (await first([
        contact({
          Addresses: [
            { AddressType: 'STREET', City: 'Street' },
            { AddressType: 'DELIVERY', City: 'Delivery' },
            { AddressType: 'POBOX', City: 'Box' },
          ],
        }),
      ])) ?? [];
    expect(found?.addresses.map(({ kind }) => kind)).toEqual([
      'billing',
      'shipping',
      'other',
    ]);
  });
});

const create = async (http: MockHttp['http'], input: ContactCreate) => {
  if (contacts.create === undefined) {
    throw new Error('The adapter cannot create contacts.');
  }
  return await contacts.create(callContext(http), input);
};
const update = async (
  http: MockHttp['http'],
  [id, changes]: readonly [string, ContactUpdate],
) => {
  if (contacts.update === undefined) {
    throw new Error('The adapter cannot change contacts.');
  }
  return await contacts.update(
    callContext(http),
    RemoteId.parse(id),
    changes,
    {},
  );
};

describe('writing a contact to a Xero organisation', () => {
  const saved = reply({ Contacts: [contact({})] });

  it('refuses a second address of one kind in a create or a change and sends nothing', async () => {
    const { http, sent } = mockHttp([]);
    const found = await create(http, {
      ...NEW,
      addresses: [
        { kind: 'billing', city: 'Salem' },
        { kind: 'billing', city: 'Eugene' },
      ],
    });
    expect(found.ok ? undefined : found.error).toMatchObject({
      code: 'unsupported',
      issues: [{ path: 'addresses.1.kind' }],
    });
    const changed = await update(http, [
      ID,
      { addresses: [{ kind: 'other' }, { kind: 'other' }] },
    ]);
    expect(changed.ok ? undefined : changed.error.code).toBe('unsupported');
    expect(sent).toEqual([]);
  });

  it('creates with PUT and a new idempotency key for each write', async () => {
    const { http, sent } = mockHttp([saved, saved]);
    expect((await create(http, NEW)).ok).toBe(true);
    await create(http, NEW);
    const [one, two] = sent;
    expect(one).toMatchObject({ method: 'PUT', retrySafe: true });
    expect(one?.url).toMatch(/\/Contacts$/);
    expect(one?.headers?.['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(one?.headers?.['idempotency-key']).not.toBe(
      two?.headers?.['idempotency-key'],
    );
  });

  it('answers a refusal of the organisation as rejected', async () => {
    const { http } = mockHttp([
      reply({ ErrorNumber: 10, Type: 'ValidationException' }, 400),
    ]);
    const found = await create(http, NEW);
    expect(found.ok ? undefined : found.error.code).toBe('rejected');
  });

  it('answers not_found for an id that is not a Xero id and sends nothing', async () => {
    const { http, sent } = mockHttp([]);
    const found = await update(http, ['JT-100', { name: 'Juniper' }]);
    expect(found.ok ? undefined : found.error.code).toBe('not_found');
    expect(sent).toEqual([]);
  });

  it('reads the contact first and changes nothing when it is not there', async () => {
    const { http, sent } = mockHttp([reply({}, 404)]);
    const found = await update(http, [ID, { name: 'Juniper' }]);
    expect(found.ok ? undefined : found.error.code).toBe('not_found');
    expect(sent.map(({ method }) => method)).toEqual(['GET']);
  });

  it('clears both addresses when the changes hold an empty list', async () => {
    const { http, sent } = mockHttp([saved, saved]);
    await update(http, [ID, { addresses: [] }]);
    const body = sent[1]?.body;
    expect(sent[1]).toMatchObject({ method: 'POST' });
    expect(sent[1]?.url).toMatch(new RegExp(`/Contacts/${ID}$`));
    expect(body?.kind === 'json' ? body.value : undefined).toEqual({
      Addresses: ['POBOX', 'STREET'].map(AddressType => ({
        AddressType,
        AddressLine1: '',
        AddressLine2: '',
        AddressLine3: '',
        City: '',
        Region: '',
        PostalCode: '',
        Country: '',
      })),
    });
  });
});
