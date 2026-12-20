// What one organisation lets this connection read.
// Written from https://developer.xero.com/documentation/guides/oauth2/scopes: accounting.settings
// covers accounts, items, tax rates and tracking categories, accounting.contacts covers contacts,
// accounting.invoices covers invoices and credit notes, so bills and vendor credits too,
// accounting.payments covers payments, and accounting.manualjournals covers manual journals. A
// document may also read tracking categories and a manual journal the Organisation, which
// accounting.settings covers.
// A user may grant fewer scopes than were asked for, so a type whose scope was not granted is left
// out of the capabilities.

import { capabilitiesOf, ok } from 'billfold/connector';
import type { Capabilities } from 'billfold';
import type {
  Adapter,
  CallContext,
  Inspection,
  Result,
} from 'billfold/connector';
import { canRead } from '../scopes';

const AREAS: Readonly<Record<string, readonly string[]>> = {
  account: ['accounting.settings'],
  item: ['accounting.settings'],
  tax_rate: ['accounting.settings'],
  tracking_category: ['accounting.settings'],
  tracking_option: ['accounting.settings'],
  contact: ['accounting.contacts'],
  invoice: ['accounting.invoices', 'accounting.settings'],
  bill: ['accounting.invoices', 'accounting.settings'],
  credit_note: ['accounting.invoices', 'accounting.settings'],
  vendor_credit: ['accounting.invoices', 'accounting.settings'],
  payment: ['accounting.payments'],
  bill_payment: ['accounting.payments'],
  journal_entry: ['accounting.manualjournals', 'accounting.settings'],
};

/** The capabilities less the types that the granted scopes do not let it read. */
export function granted(
  capabilities: Capabilities,
  scopes: readonly string[] | undefined,
): Capabilities {
  const objects = Object.fromEntries(
    Object.entries(capabilities.objects).filter(([type]) => {
      const areas = AREAS[type] ?? [];
      return areas.every(area => canRead(scopes, area));
    }),
  );
  return { ...capabilities, objects };
}

/** One version serves every organisation; what it can read depends on the granted scopes. */
export async function inspect(
  adapter: Adapter,
  { credentials }: CallContext,
): Promise<Result<Inspection>> {
  return await Promise.resolve(
    ok({
      adapterId: adapter.id,
      capabilities: granted(capabilitiesOf(adapter), credentials.scopes),
    }),
  );
}
