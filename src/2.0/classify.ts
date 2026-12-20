// What an answer of the Accounting API means.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/responsecodes
// - https://developer.xero.com/documentation/guides/oauth2/limits
//
// A 429 carries Retry-After, in seconds, when the minute or the daily limit is passed. The minute
// limit counts a fixed window of one minute, so a wait longer than that one is the daily limit.

import type { Classification, HttpResponse } from 'billfold/connector';
import { z } from 'zod';
import { readJson } from '../json';

const SECOND_MS = 1000;
const MINUTE_S = 60;

const Fault = z.object({ Type: z.string().min(1) });

const BY_STATUS: Readonly<Record<number, Classification>> = {
  401: { kind: 'error', code: 'auth_required' },
  403: { kind: 'error', code: 'permission_denied' },
  404: { kind: 'error', code: 'not_found' },
};

const REFUSED: Classification = {
  kind: 'error',
  code: 'rejected',
  reason: 'other',
  vendorCode: 'ValidationException',
};

/** The wait a 429 names, in seconds, or nothing when it names none. */
function waitOf(headers: HttpResponse['headers']): number | undefined {
  const seconds = Number(headers['retry-after'] ?? Number.NaN);
  return Number.isInteger(seconds) && seconds >= 0 ? seconds : undefined;
}

function limited(headers: HttpResponse['headers']): Classification {
  const seconds = waitOf(headers);
  if (seconds === undefined) {
    return { kind: 'retry', reason: 'rate_limited' };
  }
  const afterMs = seconds * SECOND_MS;
  return seconds > MINUTE_S
    ? { kind: 'error', code: 'quota_exhausted', retryAfterMs: afterMs }
    : { kind: 'retry', reason: 'rate_limited', afterMs };
}

function badRequest(bodyText: string): Classification {
  const type = readJson(bodyText, Fault)?.Type;
  return type === 'ValidationException'
    ? REFUSED
    : { kind: 'error', code: 'internal', vendorCode: type ?? '400' };
}

export function classify({
  status,
  headers,
  bodyText,
}: HttpResponse): Classification {
  if (status < 400) {
    return { kind: 'ok' };
  }
  if (status === 429) {
    return limited(headers);
  }
  if (status === 400) {
    return badRequest(bodyText);
  }
  if (status >= 500 && status !== 501) {
    return { kind: 'retry', reason: 'unavailable' };
  }
  return (
    BY_STATUS[status] ?? {
      kind: 'error',
      code: 'internal',
      vendorCode: String(status),
    }
  );
}
