// Opens a Xero demo company for the live tests. The variables it needs are listed in
// README.md.

import type { Connection } from '@billfold/server';
import { openLive } from '@billfold/server/testkit';
import { z } from 'zod';
import { xero } from '../../src/index';

export const Env = z.object({
  XERO_CLIENT_ID: z.string().min(1),
  XERO_CLIENT_SECRET: z.string().min(1),
  // Live tests may write records, so they run against the demo company only.
  XERO_TENANT_ID: z.string().min(1),
  // The file that `npm run sign-in` wrote. Each refresh writes it again.
  XERO_CREDENTIALS_FILE: z.string().min(1),
  // Optional: a file to add each request and its answer to.
  XERO_RECORD_TO: z.string().min(1).optional(),
});

// The address of the token and revoke calls in src/auth.ts. Both carry tokens.
const signInUrls = ['https://identity.xero.com/'];

export async function open(env: z.infer<typeof Env>): Promise<Connection> {
  const path = env.XERO_RECORD_TO;
  return await openLive({
    connector: xero,
    options: {
      clientId: env.XERO_CLIENT_ID,
      clientSecret: env.XERO_CLIENT_SECRET,
    },
    companyId: env.XERO_TENANT_ID,
    credentialsFile: env.XERO_CREDENTIALS_FILE,
    record: path === undefined ? undefined : { path, signInUrls },
  });
}
