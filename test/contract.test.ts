import { describe, expect, it } from 'vitest';
import * as xeroModule from '../src';
import { runConnectorContract } from '@billfold/server/testkit';
import { SETTINGS } from './mock';

describe('the Xero connector', () => {
  it('keeps the connector contract', async () => {
    const faults = await runConnectorContract({
      module: xeroModule,
      options: SETTINGS,
      fixtures: 'test/fixtures',
    });
    expect(faults).toEqual([]);
  });
});
