import { Credentials } from 'billfold/connector';
import { describe, expect, it } from 'vitest';
import { authOf, classifyOAuth } from '../../../connectors/xero/src/auth';
import { authContext, mockHttp, reply, SETTINGS } from './mock';

const auth = authOf(SETTINGS);
const BASIC = { kind: 'basic', user: 'client-1', password: 'secret-1' };
const TOKEN = {
  token_type: 'Bearer',
  access_token: 'access-2',
  expires_in: 1800,
  refresh_token: 'refresh-2',
  scope: 'offline_access accounting.settings.read',
};
const BASE = {
  accessToken: 'a',
  accessTokenExpiresAt: '2026-01-01T00:00:00.000Z',
  attributes: {},
};
const CALLBACK = { code: 'code-1', state: 's' };
const BACK = 'https://app.example/back';
const ORG = {
  id: 'c-1',
  tenantId: 't-1',
  tenantType: 'ORGANISATION',
  tenantName: 'Example Ltd',
};

describe('the sign-in of the Xero connector', () => {
  it.each([
    [
      'read' as const,
      'offline_access accounting.settings.read accounting.contacts.read accounting.invoices.read accounting.payments.read accounting.manualjournals.read accounting.reports.aged.read accounting.reports.balancesheet.read accounting.reports.profitandloss.read accounting.reports.trialbalance.read',
    ],
    [
      'read_write' as const,
      'offline_access accounting.settings accounting.contacts accounting.invoices accounting.payments accounting.manualjournals accounting.reports.aged.read accounting.reports.balancesheet.read accounting.reports.profitandloss.read accounting.reports.trialbalance.read',
    ],
  ])(
    'sends the user to the sign-in page with the scopes of %s access',
    (access, scope) => {
      const url = new URL(
        auth.signInUrl({ redirectUri: BACK, state: 's-1', access }),
      );
      expect(url.origin + url.pathname).toBe(
        'https://login.xero.com/identity/connect/authorize',
      );
      expect(Object.fromEntries(url.searchParams)).toEqual({
        response_type: 'code',
        client_id: 'client-1',
        redirect_uri: BACK,
        scope,
        state: 's-1',
      });
    },
  );

  it('turns the code into credentials and finds the organisations they reach', async () => {
    const practice = { ...ORG, tenantId: 't-2', tenantType: 'PRACTICEMANAGER' };
    const unnamed = { ...ORG, tenantId: 't-3', tenantName: null };
    const { http, sent } = mockHttp([
      reply(TOKEN),
      reply([ORG, practice, unnamed]),
    ]);
    const grant = await auth.exchange(authContext(http), {
      redirectUri: BACK,
      callbackParams: CALLBACK,
    });
    expect(sent[0]).toMatchObject({
      method: 'POST',
      url: 'https://identity.xero.com/connect/token',
      auth: BASIC,
      retrySafe: false,
      body: {
        kind: 'form',
        value: {
          grant_type: 'authorization_code',
          code: 'code-1',
          redirect_uri: BACK,
        },
      },
    });
    expect(sent[1]).toMatchObject({
      method: 'GET',
      url: 'https://api.xero.com/connections',
      auth: 'none',
      headers: { authorization: 'Bearer access-2' },
    });
    expect(grant.ok && grant.value).toEqual({
      credentials: {
        accessToken: 'access-2',
        accessTokenExpiresAt: '2026-01-01T00:30:00.000Z',
        refreshToken: 'refresh-2',
        refreshTokenExpiresAt: '2026-03-02T00:00:00.000Z',
        scopes: ['offline_access', 'accounting.settings.read'],
        attributes: {},
      },
      tenants: [
        { tenantId: 't-1', name: 'Example Ltd', attributes: {} },
        { tenantId: 't-3', attributes: {} },
      ],
    });
  });

  it('leaves the scopes out when the token answer does not name them', async () => {
    const { scope: _left, ...bare } = TOKEN;
    const { http } = mockHttp([reply(bare), reply([])]);
    const grant = await auth.exchange(authContext(http), {
      redirectUri: BACK,
      callbackParams: CALLBACK,
    });
    expect(grant.ok && 'scopes' in grant.value.credentials).toBe(false);
  });

  it('sends nothing when the callback has no code', async () => {
    const { http, sent } = mockHttp([]);
    const denied = await auth.exchange(authContext(http), {
      redirectUri: BACK,
      callbackParams: { error: 'access_denied', state: 's' },
    });
    expect(denied.ok || denied.error.code).toBe('auth_required');
    expect(sent).toEqual([]);
  });

  it('hands on a refused exchange and a refused list of organisations', async () => {
    const refused = mockHttp([reply({ error: 'invalid_grant' }, 400)]);
    const noList = mockHttp([
      reply(TOKEN),
      reply({ Title: 'Unauthorized' }, 401),
    ]);
    const input = { redirectUri: BACK, callbackParams: CALLBACK };
    const first = await auth.exchange(authContext(refused.http), input);
    const second = await auth.exchange(authContext(noList.http), input);
    expect([
      first.ok || first.error.code,
      second.ok || second.error.code,
    ]).toEqual(['auth_required', 'auth_required']);
  });

  it('refreshes with the refresh token, and asks for a sign-in without one', async () => {
    const { http, sent } = mockHttp([reply(TOKEN)]);
    const ctx = authContext(http);
    const refreshed = await auth.refresh(
      ctx,
      Credentials.parse({ ...BASE, refreshToken: 'refresh-1' }),
    );
    const without = await auth.refresh(ctx, Credentials.parse(BASE));
    expect(sent[0]?.body).toEqual({
      kind: 'form',
      value: { grant_type: 'refresh_token', refresh_token: 'refresh-1' },
    });
    expect(refreshed.ok && refreshed.value.refreshToken).toBe('refresh-2');
    expect(without.ok || without.error.code).toBe('auth_required');
  });

  it('revokes the refresh token, or the access token when there is none', async () => {
    const { http, sent } = mockHttp([reply(''), reply('', 400)]);
    const ctx = authContext(http);
    const done = await auth.revoke?.(
      ctx,
      Credentials.parse({ ...BASE, refreshToken: 'r' }),
    );
    const refused = await auth.revoke?.(ctx, Credentials.parse(BASE));
    expect(
      sent.map(({ url, body, auth: how }) => ({ url, body, how })),
    ).toEqual([
      {
        url: 'https://identity.xero.com/connect/revocation',
        body: { kind: 'form', value: { token: 'r' } },
        how: BASIC,
      },
      {
        url: 'https://identity.xero.com/connect/revocation',
        body: { kind: 'form', value: { token: 'a' } },
        how: BASIC,
      },
    ]);
    expect([done?.ok, refused?.ok]).toEqual([true, false]);
  });
});

describe('the meaning of an answer of the identity endpoints', () => {
  it.each([
    [200, '{}', { kind: 'ok' }],
    [429, '', { kind: 'retry', reason: 'rate_limited' }],
    [503, '', { kind: 'retry', reason: 'unavailable' }],
    [
      400,
      '{"error":"invalid_client"}',
      { kind: 'error', code: 'config_invalid', vendorCode: 'invalid_client' },
    ],
    [
      400,
      '{"error":"invalid_grant"}',
      { kind: 'error', code: 'auth_required', vendorCode: 'invalid_grant' },
    ],
    [
      401,
      'not json',
      { kind: 'error', code: 'auth_required', vendorCode: '401' },
    ],
  ])('reads status %i with body %s', (status, bodyText, meaning) => {
    expect(classifyOAuth({ status, headers: {}, bodyText })).toEqual(meaning);
  });
});
