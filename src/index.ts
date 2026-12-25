// The Xero connector for Billfold. This package exports this one value.

import { ConnectorId, ok } from '@billfold/server/connector';
import type { Connector } from '@billfold/server/connector';
import { adapterOf } from './2.0';
import { inspect } from './2.0/inspect';
import { authOf } from './auth';
import { configFields, readSettings } from './options';
import { webhooks } from './webhooks';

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
      inspect: async ctx => await inspect(adapter, ctx),
      webhooks,
    });
  },
};
