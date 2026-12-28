// What an answer of the Accounting API means.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/responsecodes
// - https://developer.xero.com/documentation/guides/oauth2/limits
//
// A 429 carries Retry-After, in seconds, when the minute or the daily limit is passed. The minute
// limit counts a fixed window of one minute, so a wait longer than that one is the daily limit.
//
// A document that has a payment or a credit allocated to it cannot be edited. The pages do not
// state the answer; a live run on 2026-12-20 got a ValidationException with the message in REASONS
// for an update of such a credit note, so it reads as rejected, record_in_use (billfold#133).

import type {
  Classification,
  Classifier,
  HttpResponse,
} from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from '../json';

const SECOND_MS = 1000;
const MINUTE_S = 60;

const Fault = z.object({
  Type: z.string().min(1),
  Elements: z
    .array(
      z.object({
        ValidationErrors: z.array(z.object({ Message: z.string() })).optional(),
      }),
    )
    .optional(),
});

type Reason = 'other' | 'record_in_use' | 'record_unused' | 'duplicate_name';

// What a ValidationException says, where it has a reason of its own. The messages about tracking
// and tax rates are from the demo company, 2026-12-27 and 2026-12-28.
const REASONS: ReadonlyMap<string, Reason> = new Map([
  [
    'This document cannot be edited as it has a payment or credit note allocated to it.',
    'record_in_use',
  ],
  [
    'This Bank Transaction cannot be edited as it has been reconciled with a Bank Statement.',
    'record_in_use',
  ],
  [
    'Tracking Option cannot be archived because it is not in use.',
    'record_unused',
  ],
  [
    'Tracking Category cannot be archived because it is not in use.',
    'record_unused',
  ],
  [
    'For each specified tracking option the name must be unique.',
    'duplicate_name',
  ],
  ['Please enter a unique category name.', 'duplicate_name'],
  ['Tax rate name must be unique.', 'duplicate_name'],
  ['Unable to edit Tax Rate as it is in use.', 'record_in_use'],
  [
    'A tax component cannot have their rate or compound status changed when the tax rate is in use.',
    'record_in_use',
  ],
]);

const BY_STATUS: Readonly<Record<number, Classification>> = {
  401: { kind: 'error', code: 'auth_required' },
  403: { kind: 'error', code: 'permission_denied' },
  404: { kind: 'error', code: 'not_found' },
};

const refused = (reason: Reason): Classification => ({
  kind: 'error',
  code: 'rejected',
  reason,
  vendorCode: 'ValidationException',
});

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

// Sandbox, 2026-12-25: a key that came before with another body, answered with status 400.
const KeyFault = z.object({
  Detail: z.string().startsWith('Idempotency Key:'),
});
const isKeyFault = ({ status, bodyText }: HttpResponse): boolean =>
  status === 400 && readJson(bodyText, KeyFault) !== undefined;

const OTHER_INPUT: Classification = {
  kind: 'error',
  code: 'validation_failed',
  paths: ['key'],
};

/**
 * Classifies the answer to a key sent with an empty body, which makes nothing (sandbox,
 * 2026-12-25): a key that was used is refused, and a new one brings NoDataProcessedException.
 */
export const classifyKey: Classifier = response => {
  if (isKeyFault(response)) {
    return { kind: 'ok' };
  }
  const { status, bodyText } = response;
  const isNew =
    status === 400 &&
    readJson(bodyText, Fault)?.Type === 'NoDataProcessedException';
  return isNew ? { kind: 'error', code: 'not_found' } : classify(response);
};

function badRequest(bodyText: string): Classification {
  const fault = readJson(bodyText, Fault);
  const type = fault?.Type;
  if (type !== 'ValidationException') {
    return { kind: 'error', code: 'internal', vendorCode: type ?? '400' };
  }
  const messages = (fault?.Elements ?? []).flatMap(
    ({ ValidationErrors: errors = [] }) => errors.map(({ Message }) => Message),
  );
  const known = messages.flatMap(message => REASONS.get(message) ?? []);
  return refused(known[0] ?? 'other');
}

export function classify(response: HttpResponse): Classification {
  const { status, headers, bodyText } = response;
  if (status < 400) {
    return { kind: 'ok' };
  }
  if (status === 429) {
    return limited(headers);
  }
  if (status === 400) {
    return isKeyFault(response) ? OTHER_INPUT : badRequest(bodyText);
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
