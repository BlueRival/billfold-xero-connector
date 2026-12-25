// Sign-in for Xero: OAuth 2.0 with an authorization code. One sign-in reaches every organisation
// the user connected. Written from:
// - https://developer.xero.com/documentation/guides/oauth2/auth-flow
// - https://developer.xero.com/documentation/guides/oauth2/tenants
// - https://developer.xero.com/documentation/guides/oauth2/token-types
// - https://developer.xero.com/documentation/guides/oauth2/scopes
// The `scope` field of the token answer is not on those pages; a sandbox sign-in returned it.

import {
  Credentials,
  Tenant,
  createError,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  AuthContext,
  Classification,
  ConnectorAuth,
  HttpRequest,
  HttpResponse,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from './json';
import type { Settings } from './options';
import { scopesFor } from './scopes';

const SIGN_IN = 'https://login.xero.com/identity/connect/authorize';
const TOKEN = 'https://identity.xero.com/connect/token';
const REVOKE = 'https://identity.xero.com/connect/revocation';
const CONNECTIONS = 'https://api.xero.com/connections';
// "refresh_token: 60 days". Each refresh returns a new refresh token.
const REFRESH_SECONDS = 60 * 24 * 60 * 60;

const Token = z.object({
  access_token: z.string().min(1),
  expires_in: z.int().positive(),
  refresh_token: z.string().min(1),
  scope: z.string().optional(),
});

const Connections = z.array(
  z.object({
    tenantId: z.string().min(1),
    tenantType: z.string(),
    tenantName: z.string().nullish(),
  }),
);

const OAuthError = z.object({ error: z.string() });

/** What an answer of the token, revoke and connections endpoints means. */
export function classifyOAuth({
  status,
  bodyText,
}: HttpResponse): Classification {
  if (status < 400) {
    return { kind: 'ok' };
  }
  if (status === 429) {
    return { kind: 'retry', reason: 'rate_limited' };
  }
  if (status >= 500) {
    return { kind: 'retry', reason: 'unavailable' };
  }
  const vendorCode = readJson(bodyText, OAuthError)?.error ?? String(status);
  const code =
    vendorCode === 'invalid_client' ? 'config_invalid' : 'auth_required';
  return { kind: 'error', code, vendorCode };
}

const later = (now: number, seconds: number): string =>
  new Date(now + seconds * 1000).toISOString();

const fromToken = (token: z.infer<typeof Token>, now: number): Credentials =>
  Credentials.parse({
    accessToken: token.access_token,
    accessTokenExpiresAt: later(now, token.expires_in),
    refreshToken: token.refresh_token,
    refreshTokenExpiresAt: later(now, REFRESH_SECONDS),
    ...(token.scope === undefined
      ? {}
      : { scopes: token.scope.split(' ').filter(Boolean) }),
    attributes: {},
  });

type Basic = Extract<HttpRequest['auth'], { readonly kind: 'basic' }>;

async function readToken(
  { http, clock }: AuthContext,
  auth: Basic,
  form: Readonly<Record<string, string>>,
): Promise<Result<Credentials>> {
  const request: HttpRequest = {
    method: 'POST',
    url: TOKEN,
    headers: { accept: 'application/json' },
    body: { kind: 'form', value: form },
    operation: 'sign_in',
    // A code works once, and a refresh token is replaced: a second try fails.
    retrySafe: false,
    auth,
  };
  const answer = await http.json(request, Token);
  return answer.ok ? ok(fromToken(answer.value.value, clock.now())) : answer;
}

const tenantFrom = ({
  tenantId,
  tenantName,
}: z.infer<typeof Connections>[number]): Tenant =>
  Tenant.parse({
    tenantId,
    ...(tenantName === null || tenantName === undefined || tenantName === ''
      ? {}
      : { name: tenantName }),
    attributes: {},
  });

/** The organisations that the new access token reaches. Practices are not companies. */
async function tenantsOf(
  { http }: AuthContext,
  { accessToken }: Credentials,
): Promise<Result<readonly Tenant[]>> {
  const request: HttpRequest = {
    method: 'GET',
    url: CONNECTIONS,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${accessToken}`,
    },
    operation: 'sign_in',
    retrySafe: true,
    auth: 'none',
  };
  const answer = await http.json(request, Connections);
  return answer.ok
    ? ok(
        answer.value.value
          .filter(({ tenantType }) => tenantType === 'ORGANISATION')
          .map(tenantFrom),
      )
    : answer;
}

/** Trades the code of the callback for credentials, and names the organisations they reach. */
async function exchanged(
  ctx: AuthContext,
  auth: Basic,
  { redirectUri, callbackParams }: Parameters<ConnectorAuth['exchange']>[1],
): ReturnType<ConnectorAuth['exchange']> {
  const { code } = callbackParams;
  if (code === undefined) {
    // The user said no, or the sign-in did not finish.
    return err(createError('auth_required'));
  }
  const credentials = await readToken(ctx, auth, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
  if (!credentials.ok) {
    return credentials;
  }
  const tenants = await tenantsOf(ctx, credentials.value);
  return tenants.ok
    ? ok({ credentials: credentials.value, tenants: tenants.value })
    : tenants;
}

async function revoked(
  { http }: AuthContext,
  auth: Basic,
  { accessToken, refreshToken }: Credentials,
): Promise<Result<void>> {
  const answer = await http.text({
    method: 'POST',
    url: REVOKE,
    // Revoking the refresh token removes every connection of the sign-in.
    body: { kind: 'form', value: { token: refreshToken ?? accessToken } },
    operation: 'sign_out',
    retrySafe: true,
    auth,
  });
  return answer.ok ? ok(undefined) : answer;
}

/** The sign-in of the connector, with the app's keys. */
export function authOf({ clientId, clientSecret }: Settings): ConnectorAuth {
  const basic: Basic = {
    kind: 'basic',
    user: clientId,
    password: clientSecret,
  };
  return {
    classify: classifyOAuth,
    signInUrl: ({ redirectUri, state, access }) =>
      `${SIGN_IN}?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: scopesFor(access),
        state,
      }).toString()}`,
    exchange: async (ctx, callback) => await exchanged(ctx, basic, callback),
    refresh: async (ctx, { refreshToken }) =>
      refreshToken === undefined
        ? err(createError('auth_required'))
        : await readToken(ctx, basic, {
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
          }),
    revoke: async (ctx, credentials) => await revoked(ctx, basic, credentials),
  };
}
