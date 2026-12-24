// Keeps the sign-in of a Xero demo company in a file, as the token endpoint returned it, plus the
// time it was received. The live test reads it into saved credentials and writes each refreshed
// token back, because Xero rotates refresh tokens.
// Token response fields: https://developer.xero.com/documentation/guides/oauth2/auth-flow

import { readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { SavedCredentials } from '@billfold/server';
import { CredentialsPayload } from '../../../src/model/credentials';
import {
  packCredentials,
  unpackCredentials,
} from '../../../src/runtime/credentials';
import { xero } from '../../../connectors/xero/src/index';

const TokenFile = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number(),
  token_type: z.string(),
  scope: z.string(),
  obtainedAt: z.iso.datetime({ offset: true }),
});
type TokenFile = z.infer<typeof TokenFile>;

const at = (start: string, seconds: number): string =>
  new Date(Date.parse(start) + seconds * 1000).toISOString();

export async function readTokens(path: string): Promise<TokenFile> {
  return TokenFile.parse(JSON.parse(await readFile(path, 'utf8')));
}

export function savedFrom(file: TokenFile, tenantId: string): SavedCredentials {
  return packCredentials(
    CredentialsPayload.parse({
      layout: 1,
      connectorId: xero.manifest.id,
      grantId: 'live-test',
      access: 'read_write',
      credentials: {
        accessToken: file.access_token,
        accessTokenExpiresAt: at(file.obtainedAt, file.expires_in),
        refreshToken: file.refresh_token,
        scopes: file.scope.split(' ').filter(Boolean),
        attributes: {},
      },
      tenants: [{ tenantId, attributes: {} }],
    }),
  );
}

function fileFrom(saved: SavedCredentials): TokenFile {
  const payload = unpackCredentials(saved, xero.manifest.id);
  if (!payload.ok) {
    throw new Error('The refreshed credentials could not be read.');
  }
  const { credentials } = payload.value;
  const now = Date.now();
  return {
    access_token: credentials.accessToken,
    refresh_token: credentials.refreshToken ?? '',
    expires_in: Math.floor(
      (Date.parse(credentials.accessTokenExpiresAt) - now) / 1000,
    ),
    token_type: 'Bearer',
    scope: (credentials.scopes ?? []).join(' '),
    obtainedAt: new Date(now).toISOString(),
  };
}

/** Writes the file whole or not at all, so a failed write never loses the refresh token. */
export async function writeTokens(
  path: string,
  saved: SavedCredentials,
): Promise<void> {
  const next = `${path}.next`;
  await writeFile(next, JSON.stringify(fileFrom(saved), null, 2), {
    mode: 0o600,
  });
  await rename(next, path);
}
