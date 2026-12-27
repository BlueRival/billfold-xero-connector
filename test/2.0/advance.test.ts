import type { ListQuery } from '@billfold/server';
import { Instant, RemoteId } from '@billfold/server';
import { encodeCursor } from '@billfold/server/connector';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { billPayments, payments } from '../../src/2.0/payment';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the answers of the UK demo company, 2026-12-26, with invented values.
const ID = '0e000000-0000-4000-8000-000000000001';
const INVOICE = 'd1000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000+0000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const advance = (fields: Fields = {}): Fields => ({
  Type: 'RECEIVE-OVERPAYMENT',
  Status: 'AUTHORISED',
  Date: MIDNIGHT,
  UpdatedDateUTC: MIDNIGHT,
  Reference: 'Deposit',
  Total: 100,
  // 30 was used on an invoice, and 20 was paid back.
  RemainingCredit: 50,
  CurrencyCode: 'USD',
  Contact: { ContactID: CONTACT, Name: 'Example Customer' },
  Allocations: [
    { Amount: 30, Date: MIDNIGHT, Invoice: { InvoiceID: INVOICE } },
  ],
  ...fields,
});
const overpayment = (fields?: Fields) => ({
  OverpaymentID: ID,
  ...advance(fields),
});
const prepayment = (fields?: Fields) => ({
  PrepaymentID: ID,
  ...advance({ Type: 'RECEIVE-PREPAYMENT', ...fields }),
});

const get = async (kind: typeof payments, id: string, answer: JsonValue) => {
  const { http, sent } = mockHttp([reply(answer), reply({}, 500)]);
  const found = await kind.get?.(callContext(http), RemoteId.parse(id));
  return { found, sent };
};
/** The payment that an overpayment is read as, or the code of its refusal. */
const read = async (fields?: Fields) => {
  const answer = { Overpayments: [overpayment(fields)] };
  const { found } = await get(payments, `overpayment:${ID}`, answer);
  return found?.ok === true ? found.value : found?.error.code;
};

describe('an overpayment or a prepayment of a Xero organisation', () => {
  it('is a payment, with what is left of it unallocated', async () => {
    expect(await read()).toEqual({
      id: `overpayment:${ID}`,
      updatedAt: '2026-01-01T00:00:00.000Z',
      status: 'posted',
      contactId: CONTACT,
      date: '2026-01-01',
      currency: 'USD',
      exchangeRate: '1',
      amount: 10_000,
      reference: 'Deposit',
      unallocated: 5000,
      allocations: [
        {
          documentType: 'invoice',
          documentId: INVOICE,
          amount: 3000,
          date: '2026-01-01',
        },
      ],
    });
  });

  it('is a bill payment when the money went out', async () => {
    const spent = prepayment({ Type: 'SPEND-PREPAYMENT' });
    const id = `prepayment:${ID}`;
    const answer = { Prepayments: [spent] };
    const { found, sent } = await get(billPayments, id, answer);
    const other = await get(payments, id, answer);
    expect(sent[0]?.url).toBe(
      `https://api.xero.com/api.xro/2.0/Prepayments/${ID}`,
    );
    expect(found?.ok === true && found.value).toMatchObject({
      id,
      allocations: [{ documentType: 'bill' }],
    });
    expect(other.found?.ok === false && other.found.error.code).toBe(
      'not_found',
    );
  });

  it('is posted when all of it is used, and void when it was voided', async () => {
    const used = await read({ Status: 'PAID', RemainingCredit: 0 });
    const voided = await read({ Status: 'VOIDED', CurrencyRate: 0.8 });
    expect(used).toMatchObject({ status: 'posted', unallocated: 0 });
    expect(voided).toMatchObject({ status: 'void', exchangeRate: '1.25' });
  });

  it('leaves out a use that was taken back', async () => {
    const [allocation] = [{ Amount: 30, Invoice: { InvoiceID: INVOICE } }];
    expect(
      await read({ Allocations: [{ ...allocation, IsDeleted: true }] }),
    ).toMatchObject({ allocations: [] });
  });

  it.each([{ Type: 'OTHER' }, { Status: 'OTHER' }, { Total: 1.005 }])(
    'is refused with %j',
    async fields => {
      expect(await read(fields)).toBe('response_invalid');
    },
  );

  it.each(['overpayment', 'overpayment:7', 'prepayment:', `credit:${ID}`])(
    'is not found by the id %s, and nothing is sent',
    async id => {
      const { found, sent } = await get(payments, id, {});
      expect(found?.ok === false && found.error.code).toBe('not_found');
      expect(sent).toEqual([]);
    },
  );

  it('is not voided here', async () => {
    const answer = reply({ Overpayments: [overpayment()] });
    const { http, sent } = mockHttp([answer]);
    const id = RemoteId.parse(`overpayment:${ID}`);
    const found = await payments.void?.(callContext(http), id, {});
    expect(found?.ok === false && found.error).toMatchObject({
      code: 'rejected',
      issues: [{ path: 'id' }],
    });
    expect(sent.map(({ method }) => method)).toEqual(['GET']);
  });
});

const pages = (pageCount: number) => ({ page: 1, pageSize: 100, pageCount });

type Page = Awaited<ReturnType<NonNullable<typeof payments.list>>> | undefined;
const idOf = ({ id }: { readonly id: string }): string => id;

describe('the list of the payments of a Xero organisation', () => {
  it('goes on with the overpayments and the prepayments, each by its pages', async () => {
    const answers = [
      { Payments: [] },
      { Overpayments: [overpayment()], pagination: pages(2) },
      { Overpayments: [], pagination: pages(2) },
      { Prepayments: [prepayment()], pagination: pages(1) },
    ];
    const { http, sent } = mockHttp(answers.map(body => reply(body)));
    const ctx = callContext(http);
    const modifiedSince = Instant.parse('2026-01-01T00:00:00.000Z');
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const query: ListQuery = {
        modifiedSince,
        ...(cursor === undefined ? {} : { cursor }),
      };
      const page: Page = await payments.list?.(ctx, query);
      ids.push(
        ...(page?.ok === true ? page.value.items.map(idOf) : ['failed']),
      );
      cursor = page?.ok === true ? page.value.nextCursor : undefined;
    } while (cursor !== undefined);
    expect(ids).toEqual([`overpayment:${ID}`, `prepayment:${ID}`]);
    expect(
      sent.map(({ url, query: asked }) => [
        url.split('/').at(-1),
        asked?.['page'],
      ]),
    ).toEqual([
      ['Payments', '1'],
      ['Overpayments', '1'],
      ['Overpayments', '2'],
      ['Prepayments', '1'],
    ]);
  });

  it('refuses a cursor that names no endpoint, or that is not one', async () => {
    const { http, sent } = mockHttp([]);
    const ctx = callContext(http);
    const beyond = encodeCursor({ v: 1, endpoint: 3, page: 1 });
    for (const cursor of [beyond, 'other']) {
      const found = await payments.list?.(ctx, { cursor });
      expect(found?.ok === false && found.error.code).toBe('cursor_expired');
    }
    expect(sent).toEqual([]);
  });

  it('hands on a failure', async () => {
    const { http } = mockHttp([reply({}, 403)]);
    const found = await payments.list?.(callContext(http), {});
    expect(found?.ok === false && found.error.code).toBe('permission_denied');
  });
});
