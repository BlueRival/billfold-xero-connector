// Reads the webhooks of Xero.
// Written from (read 2026-12-25):
// - https://developer.xero.com/documentation/guides/webhooks/overview
// - https://raw.githubusercontent.com/XeroAPI/Xero-OpenAPI/master/xero-webhooks.yaml
// The body holds a list of events, each for one record of one organisation. The header
// `x-xero-signature` holds the HMAC-SHA256 of the body in base64, made with the webhook key. To
// test an address, Xero sends bodies without events, some with a wrong signature.

import { createError, err, ok } from '@billfold/server/connector';
import type { WebhookReader } from '@billfold/server/connector';
import { TenantId } from '@billfold/server';
import type { ObjectType } from '@billfold/server';
import { z } from 'zod';
import { readJson } from './json';

/**
 * What a record of each category can be. An event of an invoice does not say whether it is a bill.
 * The others say it in `data`, which is optional, so both types are named for them too.
 */
const TYPES = new Map<string, readonly ObjectType[]>([
  ['CONTACT', ['contact']],
  ['INVOICE', ['invoice', 'bill']],
  ['CREDITNOTE', ['credit_note', 'vendor_credit']],
  ['PAYMENT', ['payment', 'bill_payment', 'refund', 'vendor_refund']],
  ['OVERPAYMENT', ['payment', 'bill_payment']],
  ['PREPAYMENT', ['payment', 'bill_payment']],
]);

const Body = z.object({
  events: z.array(z.object({ tenantId: TenantId, eventCategory: z.string() })),
});

export const webhooks: WebhookReader = {
  read: (request, secret) => {
    if (!request.isSigned(request.headers['x-xero-signature'], secret)) {
      return err(createError('permission_denied'));
    }
    const read = readJson(request.body, Body);
    return read === undefined
      ? err(createError('response_invalid'))
      : ok({
          changes: read.events.map(({ tenantId, eventCategory }) => ({
            tenantId,
            types: TYPES.get(eventCategory) ?? [],
          })),
        });
  },
};
