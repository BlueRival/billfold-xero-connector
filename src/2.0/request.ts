// The address and headers of a request to version 2.0 of the Accounting API.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/requests-and-responses (JSON only with accept)
// - https://developer.xero.com/documentation/guides/oauth2/auth-flow (the xero-tenant-id header)
// - https://developer.xero.com/documentation/api/accounting/accounts ("The ModifiedAfter filter is
//   actually an HTTP header: 'If-Modified-Since'. A UTC timestamp (yyyy-mm-ddThh:mm:ss)")
// - https://developer.xero.com/documentation/guides/idempotent-requests/idempotency/ (the
//   Idempotency-Key header on POST and PUT: a request sent again with the same key answers the
//   first answer; at most 128 characters; keys are kept for 6 minutes)
// - https://developer.xero.com/documentation/api/accounting/attachments (the body and the answer
//   are the file itself)
// Sandbox calls, 2026-12-20: a time in the header finds the records changed at or after the start
// of that second, so a record changed within the second is found.

import type { NewAttachment } from '@billfold/server';
import type {
  CallContext,
  HttpRequest,
  JsonValue,
} from '@billfold/server/connector';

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

/** What one write sends. */
export interface Write {
  /** PUT creates; POST changes a record by its path. */
  readonly method: 'PUT' | 'POST';
  readonly path: string;
  readonly operation: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly body: JsonValue;
  /** Made from the key the host gave a create, if it gave one. */
  readonly key?: string | undefined;
}

/** A write to the tenant of the call. Its key, or else a new one, makes the same request safe to send again. */
export function writeOf(
  ctx: CallContext,
  { method, body, key = crypto.randomUUID(), ...read }: Write,
): HttpRequest {
  const request = readOf(ctx, read);
  return {
    ...request,
    method,
    headers: {
      ...request.headers,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: { kind: 'json', value: body },
  };
}

/**
 * A delete from the tenant of the call. The idempotency key covers POST and PUT only, and a
 * second delete of a deleted record is refused, so it is never sent again.
 */
export function deleteOf(ctx: CallContext, read: Read): HttpRequest {
  return { ...readOf(ctx, read), method: 'DELETE', retrySafe: false };
}

// A file of 10 megabytes takes longer than other calls.
const FILE_TIMEOUT_MS = 120_000;

/** A read of what is in a file. The answer is the file itself, so JSON is not asked for. */
export const fileOf = (
  { tenant }: CallContext,
  { path, operation }: Read,
): HttpRequest => ({
  method: 'GET',
  url: `${BASE}/${path}`,
  headers: { 'xero-tenant-id': tenant.tenantId },
  operation,
  retrySafe: true,
  wantsBytes: true,
  timeoutMs: FILE_TIMEOUT_MS,
});

/** A write of a file to its own address. */
export function uploadOf(
  ctx: CallContext,
  { contentType, content }: NewAttachment,
  read: Read,
): HttpRequest {
  const request = readOf(ctx, read);
  return {
    ...request,
    method: 'PUT',
    headers: {
      ...request.headers,
      'idempotency-key': crypto.randomUUID(),
    },
    body: { kind: 'bytes', base64: content, contentType },
    timeoutMs: FILE_TIMEOUT_MS,
  };
}
