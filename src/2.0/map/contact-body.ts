// The unified contact to the body of a Contacts write.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/contacts (POST Contacts: "If you
//   exclude an element then the existing value will be preserved")
// - https://developer.xero.com/documentation/api/accounting/types ("DELIVERY address type is not
//   valid for Contacts")
// Sandbox calls, 2026-12-20: IsCustomer and IsSupplier are dropped without an error, and so is
// Website, so none of them is written. An address sent changes only the fields sent, and an empty
// value clears a field. So the addresses are sent whole: both types, every field, empty where the
// unified address has no value, and the list sent replaces the one there. The phone is the DEFAULT
// phone, sent whole the same way, so it reads back as it was written.

import type { Address, BillfoldError, ContactUpdate } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';

export type Body = { readonly [key: string]: JsonValue };
type Issue = NonNullable<BillfoldError['issues']>[number];

const TEXTS = [
  ['name', 'Name'],
  ['firstName', 'FirstName'],
  ['lastName', 'LastName'],
  ['email', 'EmailAddress'],
  ['taxNumber', 'TaxNumber'],
  ['currency', 'DefaultCurrency'],
  ['accountNumber', 'AccountNumber'],
] as const;

/** The address type of each kind a contact can hold. */
const TYPES = [
  ['billing', 'POBOX'],
  ['other', 'STREET'],
] as const;

const NO_VALUE = 'This connection cannot write this value.';

/** The elements of an address and the fields they hold. */
const ADDRESS = [
  ['AddressLine1', 'line1'],
  ['AddressLine2', 'line2'],
  ['AddressLine3', 'line3'],
  ['City', 'city'],
  ['Region', 'region'],
  ['PostalCode', 'postalCode'],
  ['Country', 'country'],
] as const;

function addressTo(type: string, address: Address | undefined): Body {
  const texts = ADDRESS.map(([to, from]): [string, string] => [
    to,
    address?.[from] ?? '',
  ]);
  return { AddressType: type, ...Object.fromEntries(texts) };
}

/** A second address of one kind, or one of a kind a contact cannot hold, is an issue. */
function addressIssues(addresses: readonly Address[]): readonly Issue[] {
  return addresses.flatMap(({ kind }, index) => {
    const isFirst = addresses.findIndex(other => other.kind === kind) === index;
    const isHeld = TYPES.some(([held]) => held === kind);
    return isFirst && isHeld
      ? []
      : [{ path: `addresses.${String(index)}.kind`, message: NO_VALUE }];
  });
}

const addressesTo = (addresses: readonly Address[]): Body => ({
  Addresses: TYPES.map(([kind, type]) =>
    addressTo(
      type,
      addresses.find(address => address.kind === kind),
    ),
  ),
});

const phoneTo = (number: string): Body => ({
  PhoneType: 'DEFAULT',
  PhoneNumber: number,
  PhoneAreaCode: '',
  PhoneCountryCode: '',
});

/** The body of a create or an update, and what of it cannot be written. */
export function contactBody(fields: ContactUpdate): {
  readonly body: Body;
  readonly issues: readonly Issue[];
} {
  const { phone, status, addresses } = fields;
  const texts = TEXTS.flatMap(([from, to]): [string, string][] => {
    const value = fields[from];
    return value === undefined ? [] : [[to, value]];
  });
  const phones = phone === undefined ? {} : { Phones: [phoneTo(phone)] };
  return {
    body: {
      ...Object.fromEntries(texts),
      ...phones,
      ...(status === undefined ? {} : { ContactStatus: status.toUpperCase() }),
      ...(addresses === undefined ? {} : addressesTo(addresses)),
    },
    issues: addressIssues(addresses ?? []),
  };
}
