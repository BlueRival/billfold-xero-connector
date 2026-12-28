import type { HttpResponse } from '@billfold/server/connector';
import { NewAttachment, RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { attachmentsOf } from '../../src/2.0/attachments';
import { callContext, mockHttp, reply } from '../mock';

const RECORD = RemoteId.parse('d7000000-0000-4000-8000-000000000001');
const FILE = RemoteId.parse('e59a2c7f-1306-4078-80f3-73537afcbba9');
const AT = `https://api.xero.com/api.xro/2.0/Invoices/${RECORD}/Attachments`;

const files = attachmentsOf('invoice', 'Invoices');

const fileOf = (name: string, more = {}) => ({
  AttachmentID: FILE,
  FileName: name,
  ...more,
});
const answer = (...names: readonly string[]) =>
  reply({ Attachments: names.map(name => fileOf(name)) });

const add = async (name: string, ...answers: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(answers);
  const file = NewAttachment.parse({
    name,
    contentType: 'application/pdf',
    content: 'aGVsbG8=',
  });
  const made = await files.add(callContext(http), RECORD, file);
  return { made, sent, writes: sent.filter(({ method }) => method !== 'GET') };
};

describe('the files of a Xero record', () => {
  it.each([
    [{ MimeType: 'image/png', ContentLength: '12' }, ['image/png', 12]],
    [{ MimeType: '', ContentLength: 12 }, [undefined, 12]],
    [{}, [undefined, undefined]],
  ])('lists a file with %j', async (more, [contentType, size]) => {
    const { http } = mockHttp([reply({ Attachments: [fileOf('a', more)] })]);
    const found = await files.list(callContext(http), RECORD, {});
    expect(found.ok && found.value.items).toStrictEqual([
      {
        id: FILE,
        name: 'a',
        ...(contentType === undefined ? {} : { contentType }),
        ...(size === undefined ? {} : { size }),
      },
    ]);
  });

  it('downloads a file as it is, without asking for JSON', async () => {
    const { http, sent } = mockHttp([
      {
        ...reply('hello'),
        headers: { 'content-type': 'text/plain' },
        bodyBase64: 'aGVsbG8=',
      },
    ]);
    const target = { recordId: RECORD, attachmentId: FILE };
    expect(await files.download(callContext(http), target)).toEqual({
      ok: true,
      value: { content: 'aGVsbG8=', contentType: 'text/plain' },
    });
    expect(sent[0]).toMatchObject({ url: `${AT}/${FILE}`, wantsBytes: true });
    expect(sent[0]?.headers).not.toHaveProperty('accept');
  });

  it('downloads a file whose type is not told', async () => {
    const { http } = mockHttp([{ ...reply('hello'), bodyBase64: 'aGVsbG8=' }]);
    const target = { recordId: RECORD, attachmentId: FILE };
    const found = await files.download(callContext(http), target);
    expect(found).toEqual({ ok: true, value: { content: 'aGVsbG8=' } });
  });

  it('sends the bytes of a new file to the address of its name', async () => {
    const name = 'Fee 50% (May) #2 & [a].pdf';
    const { made, writes } = await add(name, answer('b.pdf'), answer(name));
    expect(made).toMatchObject({ ok: true, value: { id: FILE, name } });
    expect(writes).toMatchObject([
      {
        method: 'PUT',
        url: `${AT}/Fee%2050%25%20%28May%29%20%232%20&%20%5Ba%5D.pdf`,
        body: {
          kind: 'bytes',
          base64: 'aGVsbG8=',
          contentType: 'application/pdf',
        },
      },
    ]);
  });

  it('never takes the place of a file with the same name', async () => {
    const { made, writes } = await add('Receipt.PDF', answer('receipt.pdf'));
    expect(made).toMatchObject({
      error: { code: 'rejected', reason: 'duplicate_name' },
    });
    expect(writes).toEqual([]);
  });

  it('adds no eleventh file', async () => {
    const ten = Array.from(
      { length: 10 },
      (_, index) => `${String(index)}.pdf`,
    );
    const { made, writes } = await add('new.pdf', answer(...ten));
    expect(made).toMatchObject({ error: { code: 'rejected' } });
    expect(writes).toEqual([]);
  });

  it.each(['..', '.', '\u{D800}.pdf'])(
    'refuses the name %j, which no address can hold',
    async name => {
      const { made, sent } = await add(name);
      expect(made).toMatchObject({
        error: { code: 'rejected', issues: [{ path: 'file.name' }] },
      });
      expect(sent).toEqual([]);
    },
  );

  it('gives the failure of each step', async () => {
    const missing = { ok: false, error: { code: 'not_found' } };
    const invalid = { ok: false, error: { code: 'response_invalid' } };
    const none = reply({}, 404);
    expect((await add('a.pdf', none)).made).toMatchObject(missing);
    expect((await add('a.pdf', answer(), none)).made).toMatchObject(missing);
    expect((await add('a.pdf', answer(), answer())).made).toMatchObject(
      invalid,
    );
  });

  it('finds nothing under an id that is not of Xero, and sends nothing', async () => {
    const { http, sent } = mockHttp([]);
    const ctx = callContext(http);
    const other = RemoteId.parse('INV-1');
    const missing = { error: { code: 'not_found' } };
    expect(await files.list(ctx, other, {})).toMatchObject(missing);
    for (const target of [
      { recordId: other, attachmentId: FILE },
      { recordId: RECORD, attachmentId: other },
    ]) {
      expect(await files.download(ctx, target)).toMatchObject(missing);
    }
    expect(sent).toEqual([]);
  });

  it('gives the failure of a download', async () => {
    const target = { recordId: RECORD, attachmentId: FILE };
    const get = async (response: HttpResponse) =>
      await files.download(callContext(mockHttp([response]).http), target);
    expect(await get(reply({}, 403))).toMatchObject({
      error: { code: 'permission_denied' },
    });
    expect(await get(reply('hello'))).toMatchObject({
      error: { code: 'response_invalid' },
    });
  });
});
