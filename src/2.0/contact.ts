// Reads, creates and changes contacts: one Contact is a customer, a supplier or both.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/contacts
// - https://developer.xero.com/documentation/api/accounting/types (address and phone types)
// Contacts are always read with page, which answers every element of a contact ("GET Contacts
// without paging only returns a subset of elements"). POBOX is the postal address, which bills are
// sent to; DELIVERY is where goods go; STREET is the physical address. Xero sends every address and
// phone type with empty values, so one without a value is left out. The phone is the DEFAULT one,
// its country code, area code and number joined by spaces.
// PUT Contacts creates a contact. POST Contacts/{id} changes one, and creates one when no contact
// has the id (sandbox call, 2026-12-20), so a change reads the contact first: Xero never deletes a
// contact, so one that is read is still there when it is changed. Both answer the whole contact.

import { Address, Contact as UnifiedContact } from '@billfold/server';
import type { Result } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, present, statusOf, timesOf } from './map/common';
import type { Mapped } from './map/common';
import { contactBody } from './map/contact-body';
import type { Body } from './map/contact-body';
import { Pagination, listOf, readById, recordOf } from './reads';
import type { Listed } from './reads';
import { writeOf } from './request';
import type { Write } from './request';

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

interface Kinded {
  readonly kind: Address['kind'];
}

function addressOf(address: XeroAddress): Kinded | undefined {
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

// A connection gives the addresses in the order of their kinds.
const ORDER: readonly string[] = Address.unwrap().shape.kind.options;

function addressesOf(addresses: readonly XeroAddress[]): readonly Kinded[] {
  return addresses
    .flatMap(one => {
      const address = addressOf(one);
      return address === undefined ? [] : [address];
    })
    .map(address => ({ address, at: ORDER.indexOf(address.kind) }))
    .toSorted((one, other) => one.at - other.at)
    .map(({ address }) => address);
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
    addresses: addressesOf(contact.Addresses ?? []),
  }).data;
}

const Contacts: z.ZodType<Listed<UnifiedContact>> = z
  .object({ Contacts: z.array(Contact), pagination: Pagination })
  .transform(({ Contacts: found, pagination }) => ({
    records: found.map(contactFrom),
    pageCount: pagination?.pageCount,
  }));

const Saved: z.ZodType<Listed<UnifiedContact>> = z
  .object({ Contacts: z.array(Contact) })
  .transform(({ Contacts: found }) => ({ records: found.map(contactFrom) }));

async function saved(
  ctx: CallContext,
  write: Write,
): Promise<Result<UnifiedContact>> {
  const found = await ctx.http.json(writeOf(ctx, write), Saved);
  return recordOf(found.ok ? ok(found.value.value) : found);
}

const unsupported = (issues: ReturnType<typeof contactBody>['issues']) =>
  err(createError('unsupported', { issues }));

const readContact = async (ctx: CallContext, id: string) =>
  await readById(ctx, ['Contacts', id], {
    operation: 'contact.get',
    schema: Contacts,
  });

const change = (id: string, body: Body): Write => ({
  method: 'POST',
  path: `Contacts/${id}`,
  operation: 'contact.update',
  body,
});

export const contacts: HandlerOf<'contact'> = {
  list: listOf({
    path: 'Contacts',
    operation: 'contact.list',
    schema: Contacts,
    paged: true,
    archived: true,
    changes: true,
  }),
  get: readContact,
  // Core lets through only a contact with neither role.
  create: async (ctx, input, options) => {
    const { body, issues } = contactBody(input);
    return issues.length > 0
      ? unsupported(issues)
      : await saved(ctx, {
          method: 'PUT',
          path: 'Contacts',
          operation: 'contact.create',
          body,
          ...options,
        });
  },
  update: async (ctx, id, changes) => {
    const { body, issues } = contactBody(changes);
    if (issues.length > 0) {
      return unsupported(issues);
    }
    const found = await readContact(ctx, id);
    return found.ok ? await saved(ctx, change(id, body)) : found;
  },
};
