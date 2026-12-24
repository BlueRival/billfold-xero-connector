// A mock of the HttpClient that core hands a connector. It answers each request with the next
// reply, through the connector's classifier and schema, and keeps what was sent.

import type { BillfoldError } from '@billfold/server';
import type {
  AuthContext,
  Classification,
  Classifier,
  CallContext,
  HttpClient,
  HttpRequest,
  HttpResponse,
  JsonValue,
} from '@billfold/server/connector';
import {
  Credentials,
  Tenant,
  createError,
  err,
  ok,
} from '@billfold/server/connector';
import { FakeClock } from '../../../src/testkit/clock';
import { mockLogger } from '../../../src/testkit/logger';
import { classifyOAuth } from '../../../connectors/xero/src/auth';
import { classify } from '../../../connectors/xero/src/2.0/classify';

export interface MockHttp {
  readonly http: HttpClient;
  readonly sent: readonly HttpRequest[];
}

/** A reply with a status and a body: a value is sent as JSON, a text as it is. */
export const reply = (body: JsonValue, status = 200): HttpResponse => ({
  status,
  headers: {},
  bodyText: typeof body === 'string' ? body : JSON.stringify(body),
});

// What core makes of a classification that is not `ok`, as far as these tests need.
// Paths become issues, as core makes them.
function failure(meaning: Classification): BillfoldError {
  if (meaning.kind !== 'error') {
    return createError('unavailable');
  }
  const { code, paths } = meaning;
  return paths === undefined
    ? createError(code)
    : createError(code, {
        issues: paths.map(path => ({ path, message: 'Refused.' })),
      });
}

/** A mock that reads a response with the adapter's classifier unless the request brings one. */
export function mockHttp(
  replies: readonly HttpResponse[],
  fallback: Classifier = classify,
): MockHttp {
  const sent: HttpRequest[] = [];
  const next = (request: HttpRequest): HttpResponse => {
    sent.push(request);
    return replies[sent.length - 1] ?? reply({}, 599);
  };
  return {
    sent,
    http: {
      json: async (request, schema, own = fallback) => {
        const response = next(request);
        const meaning = own(response);
        if (meaning.kind !== 'ok') {
          return err(failure(meaning));
        }
        const parsed = schema.safeParse(JSON.parse(response.bodyText));
        return await Promise.resolve(
          parsed.success
            ? ok({ value: parsed.data, response })
            : err(createError('response_invalid')),
        );
      },
      text: async (request, own = fallback) => {
        const response = next(request);
        const meaning = own(response);
        return await Promise.resolve(
          meaning.kind === 'ok' ? ok(response) : err(failure(meaning)),
        );
      },
    },
  };
}

/** A mock for the requests of sign-in, which the sign-in classifier reads. */
export const mockAuthHttp = (replies: readonly HttpResponse[]): MockHttp =>
  mockHttp(replies, classifyOAuth);

export const START = '2026-01-01T00:00:00.000Z';

export const authContext = (http: HttpClient): AuthContext => ({
  http,
  clock: new FakeClock(START),
  logger: mockLogger(),
});

export const callContext = (http: HttpClient): CallContext => ({
  ...authContext(http),
  tenant: Tenant.parse({
    tenantId: '0e8a5d40-2c3d-4b7a-9f1e-6a2b3c4d5e6f',
    attributes: {},
  }),
  credentials: Credentials.parse({
    accessToken: 'access-1',
    accessTokenExpiresAt: '2026-01-01T01:00:00.000Z',
    attributes: {},
  }),
  signal: new AbortController().signal,
});

export const SETTINGS = {
  clientId: 'client-1',
  clientSecret: 'secret-1',
} as const;
