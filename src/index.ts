// The Xero connector for Billfold. This package exports this one value.

import { ConnectorId, capabilitiesOf, ok } from 'billfold/connector';
import type { Connector } from 'billfold/connector';
import { adapterOf } from './2.0';
import { authOf } from './auth';
import { configFields, readSettings } from './options';

export const xero: Connector = {
  manifest: { id: ConnectorId.parse('xero'), name: 'Xero', pkce: false },
  configFields,
  configure: options => {
    const settings = readSettings(options);
    if (!settings.ok) {
      return settings;
    }
    const adapter = adapterOf();
    return ok({
      auth: authOf(settings.value),
      adapters: [adapter],
      // One version serves every organisation.
      inspect: async () =>
        await Promise.resolve(
          ok({ adapterId: adapter.id, capabilities: capabilitiesOf(adapter) }),
        ),
    });
  },
};
