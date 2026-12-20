// Runs the client suite against a Xero demo company. The variables it needs are listed in
// connectors/xero/README.md.

import { expect, test } from 'vitest';
import { runClientSuite } from '../../../src/testkit/client/suite';
import { Env, open } from './open';

test('a Xero demo company passes the client suite', async () => {
  const env = Env.parse(process.env);
  expect(await runClientSuite({ open: async () => await open(env) })).toEqual(
    [],
  );
});
