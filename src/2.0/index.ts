// The adapter for version 2.0 of the Accounting API.
// Limits written from https://developer.xero.com/documentation/guides/oauth2/limits: per tenant
// "Concurrent Limit: 5 calls in progress at one time", "Minute Limit: 60 calls per minute" and
// "Daily Limit: 1,000 calls per day for free plans, 5,000 calls per day for paid plans"; per app
// "App Minute Limit: 10,000 calls per minute". The daily quota given is the lower one.

import { AdapterId } from 'billfold/connector';
import type { Adapter } from 'billfold/connector';
import { classify } from './classify';
import { companyOf } from './company';

const MINUTE_MS = 60_000;

export function adapterOf(): Adapter {
  return {
    id: AdapterId.parse('2.0'),
    capabilities: {
      // A contact is a customer, a supplier or both at once.
      contactRoles: 'combined',
      currencies: 'any',
      objects: {},
      reports: {},
    },
    limits: [
      { kind: 'rate', scope: 'tenant', limit: 60, windowMs: MINUTE_MS },
      { kind: 'concurrency', scope: 'tenant', limit: 5 },
      { kind: 'daily_quota', scope: 'tenant', limit: 1000 },
      { kind: 'rate', scope: 'app', limit: 10_000, windowMs: MINUTE_MS },
    ],
    classify,
    company: companyOf(),
    objects: {},
  };
}
