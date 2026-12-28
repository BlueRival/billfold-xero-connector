import { EstimateCreate, EstimateUpdate, RemoteId } from '@billfold/server';
import type {
  HttpRequest,
  HttpResponse,
  JsonValue,
} from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { stepsTo } from '../../src/2.0/map/quote';
import { estimates } from '../../src/2.0/quote';
import { callContext, mockHttp, reply } from '../mock';

// Bodies and answers shaped as demo company calls of 2026-12-28, with invented values.
const ID = 'd5000000-0000-4000-8000-000000000001';
const CONTACT = 'c1000000-0000-4000-8000-000000000001';
const ACCOUNT = 'a1000000-0000-4000-8000-000000000002';
const ITEM = 'b1000000-0000-4000-8000-000000000001';
const MIDNIGHT = '/Date(1767225600000)/';

type Fields = Readonly<Record<string, JsonValue>>;

const quote = (fields: Fields = {}) => ({
  QuoteID: ID,
  QuoteNumber: 'QU-0001',
  Contact: { ContactID: CONTACT },
  Date: MIDNIGHT,
  Status: 'DRAFT',
  LineAmountTypes: 'EXCLUSIVE',
  LineItems: [
    {
      Description: 'Hours',
      Quantity: 2,
      UnitAmount: 10,
      LineAmount: 20,
      ItemCode: '',
      Tracking: [],
    },
  ],
  SubTotal: 20,
  TotalTax: 0,
  Total: 20,
  CurrencyCode: 'USD',
  Terms: 'Valid for a month',
  UpdatedDateUTC: MIDNIGHT,
  ...fields,
});

const answer = (status = 'DRAFT', fields: Fields = {}) =>
  reply({ Quotes: [quote({ Status: status, ...fields })] });
const NAMED = reply({ Contacts: [{ ContactID: CONTACT }] });
const REFUSED = reply({ ErrorNumber: 10, Type: 'ValidationException' }, 400);
const LOST = reply({}, 503);

const INPUT = {
  contactId: CONTACT,
  issueDate: '2026-01-01',
  currency: 'USD',
  taxMode: 'exclusive',
  lines: [
    {
      description: 'Hours',
      quantity: '2',
      unitPrice: '10',
      amount: 2000,
      tracking: [],
    },
  ],
  post: true,
} as const;

const quoteIn = (request: HttpRequest | undefined) =>
  request?.body?.kind === 'json' ? request.body.value : {};
const statusesOf = (sent: readonly HttpRequest[]) =>
  sent
    .filter(({ method }) => method !== 'GET')
    .map(request => /"Status":"(\w+)"/.exec(JSON.stringify(request.body))?.[1]);

const create = async (
  replies: readonly HttpResponse[],
  input: JsonValue = INPUT,
  key?: string,
) => {
  const { http, sent } = mockHttp(replies);
  const found = await estimates.create?.(
    callContext(http),
    EstimateCreate.parse(input),
    key === undefined ? {} : { key },
  );
  return { found, sent };
};

const update = async (replies: readonly HttpResponse[], changes: JsonValue) => {
  const { http, sent } = mockHttp(replies);
  const found = await estimates.update?.(
    callContext(http),
    RemoteId.parse(ID),
    EstimateUpdate.parse(changes),
    {},
  );
  return { found, sent };
};

const list = async (replies: readonly HttpResponse[]) => {
  const { http } = mockHttp(replies);
  return { found: await estimates.list?.(callContext(http), {}) };
};

describe('the statuses of a quote', () => {
  it.each([
    ['DRAFT', 'invoiced', ['SENT', 'ACCEPTED', 'INVOICED']],
    ['ACCEPTED', 'invoiced', ['INVOICED']],
    ['ACCEPTED', 'declined', ['SENT', 'DECLINED']],
    ['INVOICED', 'accepted', ['SENT', 'ACCEPTED']],
    ['DECLINED', 'open', ['SENT']],
    ['SENT', 'open', []],
  ])('go from %s to %s in the steps Xero takes', (from, to, steps) => {
    expect(stepsTo(from, to)).toEqual(steps);
  });

  it('keep all that the quote has at each step, and the lines with the first', async () => {
    const { found, sent } = await update(
      [answer(), answer('SENT'), answer('DECLINED')],
      { status: 'declined', lines: [{ ...INPUT.lines[0], quantity: '3' }] },
    );
    expect(found?.ok === true && found.value.status).toBe('declined');
    const kept = {
      QuoteNumber: 'QU-0001',
      Contact: { ContactID: CONTACT },
      Date: '2026-01-01',
      CurrencyCode: 'USD',
      LineAmountTypes: 'Exclusive',
      Terms: 'Valid for a month',
    };
    expect(quoteIn(sent[1])).toMatchObject({
      Quotes: [{ ...kept, Status: 'SENT', LineItems: [{ Quantity: 3 }] }],
    });
    expect(quoteIn(sent[2])).toEqual({
      Quotes: [{ ...kept, Status: 'DECLINED' }],
    });
  });

  it('stop at a step that is refused', async () => {
    const { found, sent } = await update([answer(), REFUSED], {
      status: 'accepted',
    });
    expect(found?.ok === false && found.error.code).toBe('rejected');
    expect(statusesOf(sent)).toEqual(['SENT']);
  });

  it.each([
    ['DRAFT', true, 'SENT'],
    ['ACCEPTED', true, undefined],
    ['DRAFT', false, undefined],
    ['SENT', false, 'DRAFT'],
  ])('of a %s quote with post %s send %s', async (from, post, status) => {
    const { sent } = await update([answer(from), answer(from)], { post });
    expect(statusesOf(sent)).toEqual([status]);
  });
});

describe('creating a quote', () => {
  it('makes a draft, then opens it when it is posted', async () => {
    const { found, sent } = await create([NAMED, answer(), answer('SENT')]);
    expect(found?.ok === true && found.value.status).toBe('open');
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'PUT', 'POST']);
    expect(statusesOf(sent)).toEqual([undefined, 'SENT']);
    const draft = await create([NAMED, answer()], { ...INPUT, post: false });
    expect(statusesOf(draft.sent)).toEqual([undefined]);
  });

  it('deletes the draft when it cannot be opened, and answers why', async () => {
    const { found, sent } = await create([
      NAMED,
      answer(),
      REFUSED,
      answer('DELETED'),
    ]);
    expect(found?.ok === false && found.error.code).toBe('rejected');
    expect(statusesOf(sent)).toEqual([undefined, 'SENT', 'DELETED']);
  });

  it('answers the first failure when the draft cannot be deleted either', async () => {
    const { found } = await create([NAMED, answer(), REFUSED, LOST]);
    expect(found?.ok === false && found.error.code).toBe('rejected');
  });

  it('leaves the draft for the same create sent again, when it has a key', async () => {
    const replies = [NAMED, answer(), LOST];
    const { found, sent } = await create(replies, INPUT, 'order-7');
    expect(found?.ok === false && found.error.code).toBe('unavailable');
    expect(statusesOf(sent)).toEqual([undefined, 'SENT']);
  });

  it('refuses an account without a code at its line, and writes nothing', async () => {
    const accounts = { Accounts: [{ AccountID: ACCOUNT, Code: null }] };
    const { found, sent } = await create([reply(accounts)], {
      ...INPUT,
      lines: [{ ...INPUT.lines[0], accountId: ACCOUNT }],
    });
    expect(found?.ok === false && found.error).toMatchObject({
      code: 'rejected',
      issues: [{ path: 'lines.0.accountId' }],
    });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['accountId', ACCOUNT],
    ['itemId', ITEM],
  ])('stops when the read for the %s fails', async (field, id) => {
    const { found, sent } = await create(
      field === 'accountId' ? [LOST] : [NAMED, LOST],
      { ...INPUT, lines: [{ ...INPUT.lines[0], [field]: id }] },
    );
    expect(found?.ok === false && found.error.code).toBe('unavailable');
    expect(sent.every(({ method }) => method === 'GET')).toBe(true);
  });
});

describe('reading quotes', () => {
  const line = { LineAmount: 20, AccountCode: '200', ItemCode: 'GONE' };

  it('asks for another page only after a full one, and leaves out deleted quotes', async () => {
    const full = Array.from({ length: 100 }, (_, index) =>
      quote({ Status: index === 0 ? 'DELETED' : 'SENT' }),
    );
    const first = await list([reply({ Quotes: full })]);
    expect(first.found).toMatchObject({ ok: true });
    const page = first.found?.ok === true ? first.found.value : undefined;
    expect(page?.items).toHaveLength(99);
    expect(typeof page?.nextCursor).toBe('string');
    const last = await list([reply({ Quotes: full.slice(1) })]);
    expect(
      last.found?.ok === true && last.found.value.nextCursor,
    ).toBeUndefined();
  });

  it('gives a line the ids of its codes, and none for a code that is gone', async () => {
    const { found } = await list([
      reply({ Quotes: [quote({ LineItems: [line] })] }),
      reply({ Accounts: [{ AccountID: ACCOUNT, Code: '200' }] }),
      reply({ Items: [] }),
    ]);
    const read = found?.ok === true ? found.value.items[0]?.lines : undefined;
    expect(read).toEqual([{ accountId: ACCOUNT, amount: 2000, tracking: [] }]);
  });

  it.each([1, 2])('fails when read %s for the codes fails', async at => {
    const replies = [
      reply({ Quotes: [quote({ LineItems: [line] })] }),
      reply({ Accounts: [] }),
      reply({ Items: [] }),
    ].with(at, LOST);
    const { found } = await list(replies);
    expect(found?.ok === false && found.error.code).toBe('unavailable');
  });
});

describe('a quote that is not there', () => {
  it.each([
    ['another kind of id', 'QU-0001', []],
    ['a deleted quote', ID, [answer('DELETED')]],
    ['an unknown id', ID, [reply({}, 404)]],
  ])('is not found by %s, and nothing is written', async (_, id, replies) => {
    const { http, sent } = mockHttp(replies);
    const ctx = callContext(http);
    const remoteId = RemoteId.parse(id);
    const gone = await estimates.delete?.(ctx, remoteId, {});
    expect(gone?.ok === false && gone.error.code).toBe('not_found');
    expect(sent).toHaveLength(replies.length);
  });

  it('is an answer that cannot be read when Xero gives no quote', async () => {
    const { found } = await update([reply({ Quotes: [] })], { post: true });
    expect(found?.ok === false && found.error.code).toBe('response_invalid');
  });
});
