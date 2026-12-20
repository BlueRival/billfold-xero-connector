// The address and headers of a request to version 2.0 of the Accounting API.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/requests-and-responses (JSON only with accept)
// - https://developer.xero.com/documentation/guides/oauth2/auth-flow (the xero-tenant-id header)

import type { CallContext, HttpRequest } from 'billfold/connector';

const BASE = 'https://api.xero.com/api.xro/2.0';

/** A read of one path, for example `Organisation`, from the tenant of the call. */
export function readOf(
  { tenant }: CallContext,
  path: string,
  operation: string,
  query?: Readonly<Record<string, string>>,
): HttpRequest {
  return {
    method: 'GET',
    url: `${BASE}/${path}`,
    // Without accept, the API answers in XML.
    headers: { accept: 'application/json', 'xero-tenant-id': tenant.tenantId },
    ...(query === undefined ? {} : { query }),
    operation,
    retrySafe: true,
  };
}
