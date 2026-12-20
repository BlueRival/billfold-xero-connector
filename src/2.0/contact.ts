// Reads contacts: one Contact is a customer, a supplier or both.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/contacts
// - https://developer.xero.com/documentation/api/accounting/types (address and phone types)
// Contacts are always read with page, which answers every element of a contact ("GET Contacts
// without paging only returns a subset of elements"). POBOX is the postal address, which bills are
// sent to; DELIVERY is where goods go; STREET is the physical address. Xero sends every address and
// phone type with empty values, so one without a value is left out. The phone is the DEFAULT one,
// its country code, area code and number joined by spaces.

import { Contact as UnifiedContact } from 'billfold';
import type { Address } from 'billfold';
import type { HandlerOf } from 'billfold/connector';
import { z } from 'zod';
import { LEFT_OUT, present, statusOf, timesOf } from './map/common';
import type { Mapped } from './map/common';
import { Pagination, listOf, readById } from './reads';
import type { Listed } from './reads';

const Text = z.string().nullish();

const XeroAddress = z.object({
  AddressType: z.string(),
  AddressLine1: Text,
  AddressLine2: Text,
  AddressLine3: Text,
  City: Text,
  Region: Text,
  PostalCode: Text,
  Country: Text,
});
type XeroAddress = z.infer<typeof XeroAddress>;

const Phone = z.object({
  PhoneType: z.string(),
  PhoneNumber: Text,
  PhoneAreaCode: Text,
  PhoneCountryCode: Text,
});
type Phone = z.infer<typeof Phone>;

const Contact = z.object({
  ContactID: z.string(),
  ContactStatus: z.string(),
  Name: z.string(),
  FirstName: Text,
  LastName: Text,
  EmailAddress: Text,
  Website: Text,
  TaxNumber: Text,
  AccountNumber: Text,
  DefaultCurrency: Text,
  IsCustomer: z.boolean().optional(),
  IsSupplier: z.boolean().optional(),
  Addresses: z.array(XeroAddress).readonly().optional(),
  Phones: z.array(Phone).readonly().optional(),
  UpdatedDateUTC: z.string().optional(),
});
type Contact = z.infer<typeof Contact>;

const KINDS: Readonly<Record<string, Address['kind']>> = {
  POBOX: 'billing',
  DELIVERY: 'shipping',
  STREET: 'other',
};

function addressOf(address: XeroAddress): object | undefined {
  const kind = KINDS[address.AddressType];
  const values = present({
    line1: address.AddressLine1,
    line2: address.AddressLine2,
    line3: address.AddressLine3,
    city: address.City,
    region: address.Region,
    postalCode: address.PostalCode,
    country: address.Country,
  });
  return kind === undefined || Object.keys(values).length === 0
    ? undefined
    : { kind, ...values };
}

function phoneOf(phones: readonly Phone[]): string | undefined {
  const phone = phones.find(({ PhoneType }) => PhoneType === 'DEFAULT');
  const parts = [
    phone?.PhoneCountryCode,
    phone?.PhoneAreaCode,
    phone?.PhoneNumber,
  ].filter(part => part !== undefined && part !== null && part !== '');
  return phone?.PhoneNumber === undefined ||
    phone.PhoneNumber === null ||
    phone.PhoneNumber === ''
    ? undefined
    : parts.join(' ');
}

/** The unified contact, left out when its status has no unified equivalent. */
export function contactFrom(contact: Contact): Mapped<UnifiedContact> {
  const status = statusOf(contact.ContactStatus);
  if (status === undefined) {
    return LEFT_OUT;
  }
  return UnifiedContact.safeParse({
    ...present({
      id: contact.ContactID,
      ...timesOf(contact),
      status,
      name: contact.Name,
      firstName: contact.FirstName,
      lastName: contact.LastName,
      email: contact.EmailAddress,
      phone: phoneOf(contact.Phones ?? []),
      website: contact.Website,
      taxNumber: contact.TaxNumber,
      currency: contact.DefaultCurrency,
      accountNumber: contact.AccountNumber,
    }),
    isCustomer: contact.IsCustomer ?? false,
    isVendor: contact.IsSupplier ?? false,
    addresses: (contact.Addresses ?? []).flatMap(one => {
      const address = addressOf(one);
      return address === undefined ? [] : [address];
    }),
  }).data;
}

const Contacts: z.ZodType<Listed<UnifiedContact>> = z
  .object({ Contacts: z.array(Contact), pagination: Pagination })
  .transform(({ Contacts: found, pagination }) => ({
    records: found.map(contactFrom),
    pageCount: pagination?.pageCount,
  }));

export const contacts: HandlerOf<'contact'> = {
  list: listOf({
    path: 'Contacts',
    operation: 'contact.list',
    schema: Contacts,
    paged: true,
    archived: true,
    changes: true,
  }),
  get: async (ctx, id) =>
    await readById(ctx, ['Contacts', id], {
      operation: 'contact.get',
      schema: Contacts,
    }),
};
