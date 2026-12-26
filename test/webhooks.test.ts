import { createHmac } from 'node:crypto';
import { readWebhook } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { xero } from '../src';
import { SETTINGS } from './mock';

const SECRET = 'webhook-key';

const event = (eventCategory: string, tenantId = 'c1') => ({
  resourceUrl: 'https://api.xero.com/api.xro/2.0/Contacts/r1',
  resourceId: 'r1',
  tenantId,
  tenantType: 'ORGANISATION',
  eventCategory,
  eventType: 'UPDATE',
  eventDateUtc: '2026-12-01T10:00:00.000',
});
const bodyOf = (events: readonly Readonly<Record<string, string>>[]) =>
  JSON.stringify({
    events,
    firstEventSequence: 1,
    lastEventSequence: events.length,
    entropy: 'S0m3r4nd0mt3xt',
  });

/** Reads a body that is signed with a key. */
const read = async (body: string, key = SECRET) =>
  await readWebhook({
    connector: xero,
    options: SETTINGS,
    secret: SECRET,
    headers: {
      'x-xero-signature': createHmac('sha256', key)
        .update(body)
        .digest('base64'),
    },
    body,
  });

describe('webhooks', () => {
  it('says which types of records changed in each company', async () => {
    const body = bodyOf([
      event('INVOICE'),
      event('CONTACT', 'c2'),
      event('INVOICE'),
      event('PREPAYMENT', 'c3'),
      event('SUBSCRIPTION', 'c4'),
    ]);
    expect(await read(body)).toEqual({
      ok: true,
      value: {
        reply: { status: 200, body: '' },
        changes: [
          { companyId: 'c1', types: ['invoice', 'bill'] },
          { companyId: 'c2', types: ['contact'] },
          { companyId: 'c3', types: ['payment', 'bill_payment'] },
        ],
      },
    });
  });

  it('refuses one that is signed with another key', async () => {
    expect(await read(bodyOf([]), 'another')).toMatchObject({
      value: { reply: { status: 401 }, changes: [] },
    });
  });

  it('takes one without events', async () => {
    expect(await read(bodyOf([]))).toMatchObject({
      value: { reply: { status: 200 }, changes: [] },
    });
  });

  it('says when a body has another shape', async () => {
    expect(await read('{}')).toMatchObject({
      error: { code: 'response_invalid' },
    });
  });

  it('reads webhooks for the types that the capabilities name', async () => {
    const events = [
      'CONTACT',
      'INVOICE',
      'CREDITNOTE',
      'PAYMENT',
      'OVERPAYMENT',
    ].map(name => event(name));
    const found = await read(bodyOf(events));
    const types = found.ok
      ? found.value.changes.flatMap(change => change.types)
      : [];
    const configured = xero.configure(SETTINGS);
    const [adapter] = configured.ok ? configured.value.adapters : [];
    const told = Object.entries(adapter?.capabilities.objects ?? {})
      .filter(([, table]) => table.webhooks === true)
      .map(([type]) => type);
    expect(new Set(types)).toEqual(new Set(told));
  });
});
