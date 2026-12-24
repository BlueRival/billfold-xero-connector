// A user's file that loads the connector with require. It is type checked, never run.

import type { Connector } from '@billfold/server';
import { xero } from '@billfold/xero';

export const connector: Connector = xero;
