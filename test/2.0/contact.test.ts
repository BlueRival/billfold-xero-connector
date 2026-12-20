import type { JsonValue } from 'billfold/connector';
import { describe, expect, it } from 'vitest';
import { contacts } from '../../../../connectors/xero/src/2.0/contact';
import { callContext, mockHttp, reply } from '../mock';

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
});
