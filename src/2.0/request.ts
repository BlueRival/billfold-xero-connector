// The address and headers of a request to version 2.0 of the Accounting API.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/requests-and-responses (JSON only with accept)
// - https://developer.xero.com/documentation/guides/oauth2/auth-flow (the xero-tenant-id header)
// - https://developer.xero.com/documentation/api/accounting/accounts ("The ModifiedAfter filter is
//   actually an HTTP header: 'If-Modified-Since'. A UTC timestamp (yyyy-mm-ddThh:mm:ss)")
// Sandbox calls, 2026-12-20: a time in the header finds the records changed at or after the start
// of that second, so a record changed within the second is found.

import type { CallContext, HttpRequest } from 'billfold/connector';

const BASE = 'https://api.xero.com/api.xro/2.0';

/** What one read asks for. */
export interface Read {
  /** For example `Organisation` or `Accounts/{id}`. */
  readonly path: string;
  readonly operation: string;
  readonly query?: Readonly<Record<string, string>>;
  /** Only the records changed at or after this instant, to the second. */
  readonly since?: string;
}

/** The instant as the header takes it: UTC, to the second, without a zone. */
const secondOf = (instant: string): string =>
  new Date(instant).toISOString().slice(0, 'yyyy-mm-ddThh:mm:ss'.length);

/** A read from the tenant of the call. */
export function readOf(
  { tenant }: CallContext,
  { path, operation, query, since }: Read,
): HttpRequest {
  return {
    method: 'GET',
    url: `${BASE}/${path}`,
    headers: {
      // Without accept, the API answers in XML.
      accept: 'application/json',
      'xero-tenant-id': tenant.tenantId,
      ...(since === undefined ? {} : { 'if-modified-since': secondOf(since) }),
    },
    ...(query === undefined ? {} : { query }),
    operation,
    retrySafe: true,
  };
}
