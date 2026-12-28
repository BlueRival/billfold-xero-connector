// The scopes the connector asks for. Xero apps made after 2 March 2026 use the granular scopes:
// https://developer.xero.com/documentation/guides/oauth2/scopes

import type { Access } from '@billfold/server';

// Each area that can be read and written: the read scope adds `.read`.
const WRITABLE = [
  'accounting.settings',
  'accounting.contacts',
  'accounting.invoices',
  'accounting.payments',
  'accounting.manualjournals',
  'accounting.banktransactions',
  'accounting.attachments',
] as const;

// The reports the connector reads. The balance sheet is read from the trial balance, and core
// computes the aged reports, so their scopes are not asked for.
const REPORTS = [
  'accounting.reports.profitandloss.read',
  'accounting.reports.trialbalance.read',
] as const;

/** The scopes of a sign-in with this access, as one space separated text. */
export function scopesFor(access: Access): string {
  const areas = WRITABLE.map(area =>
    access === 'read' ? `${area}.read` : area,
  );
  return ['offline_access', ...areas, ...REPORTS].join(' ');
}

/** True when the granted scopes allow reading this area: the write scope includes the read. */
export function canRead(
  scopes: readonly string[] | undefined,
  area: string,
): boolean {
  return (
    scopes === undefined ||
    scopes.some(scope => scope === area || scope === `${area}.read`)
  );
}

/** True when the granted scopes allow writing this area: only the scope without `.read` does. */
export function canWrite(
  scopes: readonly string[] | undefined,
  area: string,
): boolean {
  return scopes === undefined || scopes.includes(area);
}
