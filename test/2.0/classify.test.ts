import type { Classification } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { classify } from '../../../../connectors/xero/src/2.0/classify';

// The body of a 400, as on the Accounting API's response codes page.
const VALIDATION = JSON.stringify({
  ErrorNumber: 10,
  Type: 'ValidationException',
  Message: 'A validation exception occurred',
  Elements: [
    { ValidationErrors: [{ Message: 'Email address must be valid' }] },
  ],
});

const answer = (
  status: number,
  bodyText = '',
  headers: Readonly<Record<string, string>> = {},
) => classify({ status, headers, bodyText });

describe('what an answer of the Accounting API means', () => {
  it.each<[number, Classification]>([
    [200, { kind: 'ok' }],
    [401, { kind: 'error', code: 'auth_required' }],
    [403, { kind: 'error', code: 'permission_denied' }],
    [404, { kind: 'error', code: 'not_found' }],
    [500, { kind: 'retry', reason: 'unavailable' }],
    [503, { kind: 'retry', reason: 'unavailable' }],
    [412, { kind: 'error', code: 'internal', vendorCode: '412' }],
    [501, { kind: 'error', code: 'internal', vendorCode: '501' }],
  ])('reads status %i', (status, meaning) => {
    expect(answer(status)).toEqual(meaning);
  });

  it('retries a passed minute limit after the wait the answer names', () => {
    expect(answer(429, '', { 'retry-after': '17' })).toEqual({
      kind: 'retry',
      reason: 'rate_limited',
      afterMs: 17_000,
    });
  });

  it('retries a passed limit with no wait named after a wait of its own choosing', () => {
    expect(answer(429)).toEqual({ kind: 'retry', reason: 'rate_limited' });
  });

  it('ends the call when the daily limit is passed', () => {
    expect(answer(429, '', { 'retry-after': '3600' })).toEqual({
      kind: 'error',
      code: 'quota_exhausted',
      retryAfterMs: 3_600_000,
    });
  });

  it('reads a validation exception as a refusal', () => {
    expect(answer(400, VALIDATION)).toEqual({
      kind: 'error',
      code: 'rejected',
      reason: 'other',
      vendorCode: 'ValidationException',
    });
  });

  // As a live run on 2026-12-20 answered an update of a credit note allocated to a document.
  it('reads a refusal to edit a document that has been allocated as in use', () => {
    const allocated = JSON.stringify({
      Type: 'ValidationException',
      Elements: [
        {
          ValidationErrors: [
            {
              Message:
                'This document cannot be edited as it has a payment or credit note allocated to it.',
            },
          ],
        },
      ],
    });
    expect(answer(400, allocated)).toEqual({
      kind: 'error',
      code: 'rejected',
      reason: 'record_in_use',
      vendorCode: 'ValidationException',
    });
    expect(
      answer(400, '{"Type":"ValidationException","Elements":[{}]}'),
    ).toEqual(answer(400, VALIDATION));
  });

  it('reads any other 400 as a fault, with its type for the log', () => {
    expect(answer(400, '{"Type":"QueryParseException"}')).toEqual({
      kind: 'error',
      code: 'internal',
      vendorCode: 'QueryParseException',
    });
    expect(answer(400, 'not json')).toEqual({
      kind: 'error',
      code: 'internal',
      vendorCode: '400',
    });
  });
});
