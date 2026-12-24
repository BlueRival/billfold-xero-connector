// Runs the client suite against a Xero demo company. The variables it needs are listed in
// README.md.

import { expect, test } from 'vitest';
import { runClientSuite } from '@billfold/server/testkit';
import { Env, open } from './open';

test('a Xero demo company passes the client suite', async () => {
  const env = Env.parse(process.env);
  expect(await runClientSuite({ open: async () => await open(env) })).toEqual(
    [],
  );
});
