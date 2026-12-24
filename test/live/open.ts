// Opens a Xero demo company for the live tests. The variables it needs are listed in
// connectors/xero/README.md.

import { connect } from '@billfold/server';
import type {
  Connection,
  Logger,
  SavedCredentials,
  UpdateCredentials,
} from '@billfold/server';
import { z } from 'zod';
import { xero } from '../../../connectors/xero/src/index';
import { recordingFetch } from '../record';
import { readTokens, savedFrom, writeTokens } from './tokens';

export const Env = z.object({
  XERO_CLIENT_ID: z.string().min(1),
  XERO_CLIENT_SECRET: z.string().min(1),
  // Live tests may write records, so they run against the demo company only.
  XERO_TENANT_ID: z.string().min(1),
  XERO_TOKENS_FILE: z.string().min(1),
  // Optional: a file to append each exchange to. See ../record.ts.
  XERO_RECORD_TO: z.string().min(1).optional(),
});

// The token and revoke endpoints that connectors/xero/src/auth.ts calls. Both carry tokens.
const isSignIn = (url: string): boolean =>
  url.startsWith('https://identity.xero.com/');

// Core logs operations, outcomes and field paths, never a vendor's text. Requests that were
// answered are left out, because there are many.
const print: Logger['debug'] = (event, fields) => {
  if (event !== 'request_answered') {
    console.error(event, fields);
  }
};
const logger: Logger = { debug: print, info: print, warn: print, error: print };

const fetchFor = (record: string | undefined) =>
  record === undefined ? {} : { fetch: recordingFetch(record, isSignIn) };

export async function open(env: z.infer<typeof Env>): Promise<Connection> {
  const path = env.XERO_TOKENS_FILE;
  let saved: SavedCredentials = savedFrom(
    await readTokens(path),
    env.XERO_TENANT_ID,
  );
  // One process holds the file, so a chain of promises is the lock.
  let turn: Promise<SavedCredentials> = Promise.resolve(saved);
  const updateCredentials: UpdateCredentials = async refresh => {
    turn = turn.then(async () => {
      saved = await refresh(saved);
      await writeTokens(path, saved);
      return saved;
    });
    return await turn;
  };
  const connection = await connect({
    connector: xero,
    options: {
      clientId: env.XERO_CLIENT_ID,
      clientSecret: env.XERO_CLIENT_SECRET,
    },
    credentials: saved,
    companyId: env.XERO_TENANT_ID,
    updateCredentials,
    logger,
    ...fetchFor(env.XERO_RECORD_TO),
  });
  if (!connection.ok) {
    throw new Error(`connect failed: ${connection.error.code}`);
  }
  return connection.value;
}
