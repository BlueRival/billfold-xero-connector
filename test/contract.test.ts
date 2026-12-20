import { describe, expect, it } from 'vitest';
import * as xeroModule from '../../../connectors/xero/src';
import { runConnectorContract } from '../../../src/testkit/contract/run';
import { SETTINGS } from './mock';

describe('the Xero connector', () => {
  it('keeps the connector contract', async () => {
    const faults = await runConnectorContract({
      module: xeroModule,
      options: SETTINGS,
      fixtures: 'test/connectors/xero/fixtures',
    });
    expect(faults).toEqual([]);
  });
});
