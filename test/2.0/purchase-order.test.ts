import { PurchaseOrderUpdate, RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { purchaseOrders } from '../../src/2.0/purchase-order';
import { callContext, mockHttp, reply } from '../mock';

// Bodies and answers shaped as demo company calls of 2026-12-28, with invented values.
const ID = 'd6000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

const answer = (status: string) => ({
  PurchaseOrders: [
    {
      Type: 'PURCHASEORDER',
      PurchaseOrderID: ID,
      PurchaseOrderNumber: 'PO-0001',
      Contact: { ContactID: CONTACT },
      Date: MIDNIGHT,
      Status: status,
      LineAmountTypes: 'Exclusive',
      LineItems: [],
      SubTotal: 0,
      TotalTax: 0,
      Total: 0,
      CurrencyCode: 'USD',
      UpdatedDateUTC: MIDNIGHT,
    },
  ],
});

const update = async (from: string, changes: JsonValue) => {
  const { http, sent } = mockHttp([reply(answer(from)), reply(answer(from))]);
  await purchaseOrders.update?.(
    callContext(http),
    RemoteId.parse(ID),
    PurchaseOrderUpdate.parse(changes),
    {},
  );
  const body = sent[1]?.body;
  return body?.kind === 'json' ? body.value : undefined;
};

describe('the purchase orders of a Xero organisation', () => {
  it.each([
    ['DRAFT', { post: true }, { Status: 'AUTHORISED' }],
    ['SUBMITTED', { post: true }, { Status: 'AUTHORISED' }],
    ['BILLED', { post: true }, {}],
    ['AUTHORISED', { post: false }, { Status: 'DRAFT' }],
    ['BILLED', { status: 'open' }, { Status: 'AUTHORISED' }],
    ['DRAFT', { status: 'closed' }, { Status: 'BILLED' }],
    ['BILLED', { reference: 'Order 7' }, { Reference: 'Order 7' }],
  ])('sends for a %s order and %j only %j', async (from, changes, body) => {
    expect(await update(from, changes)).toEqual({ PurchaseOrders: [body] });
  });

  it.each([
    ['DRAFT', 'draft'],
    ['SUBMITTED', 'awaiting_approval'],
    ['AUTHORISED', 'open'],
    ['BILLED', 'closed'],
    ['DELETED', 'not_found'],
  ])('reads %s as %s', async (status, unified) => {
    const { http } = mockHttp([reply(answer(status))]);
    const found = await purchaseOrders.get?.(
      callContext(http),
      RemoteId.parse(ID),
    );
    expect(found?.ok === true ? found.value.status : found?.error.code).toBe(
      unified,
    );
  });

  it('cannot be voided, since Xero only deletes them', () => {
    expect(Object.keys(purchaseOrders)).not.toContain('void');
  });
});
