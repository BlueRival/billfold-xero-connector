// Signs in to a Xero demo company once, and writes the credentials file of the live tests. It
// prints the companies of the sign-in with their ids. README.md lists the variables.
//
//   npm run sign-in

import { signInLive } from '@billfold/server/testkit';
import { z } from 'zod';
import { xero } from '../dist/index.mjs';

const env = z
  .object({
    XERO_CLIENT_ID: z.string().min(1),
    XERO_CLIENT_SECRET: z.string().min(1),
    XERO_REDIRECT_URI: z.url(),
    XERO_CREDENTIALS_FILE: z.string().min(1),
  })
  .parse(process.env);

console.log(
  await signInLive({
    connector: xero,
    options: {
      clientId: env.XERO_CLIENT_ID,
      clientSecret: env.XERO_CLIENT_SECRET,
    },
    redirectUri: env.XERO_REDIRECT_URI,
    credentialsFile: env.XERO_CREDENTIALS_FILE,
  }),
);
