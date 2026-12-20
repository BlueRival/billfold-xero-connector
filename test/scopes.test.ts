import { describe, expect, it } from 'vitest';
import { canRead } from '../../../connectors/xero/src/scopes';

describe('what the granted scopes let the connector read', () => {
  it.each([
    [['accounting.journals.read'], true],
    [['accounting.journals'], true],
    [['accounting.journalsx.read', 'accounting.settings'], false],
    [[], false],
  ])('reads journals with the scopes %j: %s', (scopes, can) => {
    expect(canRead(scopes, 'accounting.journals')).toBe(can);
  });

  it('reads every area when the token named no scopes', () => {
    expect(canRead(undefined, 'accounting.journals')).toBe(true);
  });
});
