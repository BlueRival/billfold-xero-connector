// Lists, downloads and adds the files attached to a record.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/attachments
// - https://github.com/XeroAPI/Xero-OpenAPI (xero_accounting.yaml: the content by AttachmentID)
// - "10 attachments can be uploaded per document (each up to 10mb in size)". A megabyte is taken
//   as 1,000,000 bytes, since the page does not say which it means.
// - A name with one of < > : " / \ | ? * \0 + is refused.
// - "If an attachment already exists on the specified document, then the attachment being uploaded
//   will overwrite it", so the files are listed first, and a name that is there is refused.
// - "the characters should not be encoded unless they're brackets". A character that no address can
//   hold, such as a space, is encoded all the same.
// - There is no way to delete a file, so there is no `remove`.

import { createError, err, ok } from '@billfold/server/connector';
import type {
  AttachmentHandler,
  CallContext,
  Result,
} from '@billfold/server/connector';
import { Attachment } from '@billfold/server';
import type { NewAttachment } from '@billfold/server';
import { z } from 'zod';
import { isXeroId } from './reads';
import { fileOf, readOf, uploadOf } from './request';

const MAX_PER_RECORD = 10;

/** What a file can be. The slashes, which no name can have, are left to core. */
export const FILES = {
  maxBytes: 10_000_000,
  maxPerRecord: MAX_PER_RECORD,
  notInName: ['<', '>', ':', '"', '|', '?', '*', '+'],
} as const;

// The page gives ContentLength as a text, and the specification as a number.
const Size = z.union([z.int(), z.string().regex(/^\d+$/).transform(Number)]);

const Files = z
  .object({
    Attachments: z.array(
      z.object({
        AttachmentID: z.string(),
        FileName: z.string(),
        MimeType: z.string().optional(),
        ContentLength: Size.optional(),
      }),
    ),
  })
  .transform(({ Attachments: files }) =>
    files.map(({ AttachmentID, FileName, MimeType = '', ContentLength }) => ({
      id: AttachmentID,
      name: FileName,
      ...(MimeType === '' ? {} : { contentType: MimeType }),
      ...(ContentLength === undefined ? {} : { size: ContentLength }),
    })),
  )
  .pipe(z.array(Attachment));

const notFound = () => err(createError('not_found'));

const refused = (
  reason: 'duplicate_name' | 'other',
  path: string,
  message: string,
) => err(createError('rejected', { reason, issues: [{ path, message }] }));

/** Where the files of one record are, for one kind of record. */
interface Place {
  /** The unified type, which names the operations. */
  readonly object: string;
  /** For example `Invoices`. */
  readonly collection: string;
}

const pathOf = ({ collection }: Place, recordId: string): string =>
  `${collection}/${recordId}/Attachments`;

async function filesOf(
  ctx: CallContext,
  place: Place,
  recordId: string,
): Promise<Result<readonly Attachment[]>> {
  if (!isXeroId(recordId)) {
    return notFound();
  }
  const request = readOf(ctx, {
    path: pathOf(place, recordId),
    operation: `${place.object}.attachments.list`,
  });
  const found = await ctx.http.json(request, Files);
  return found.ok ? ok(found.value.value) : found;
}

/** The name in an address: `encodeURI` leaves the round brackets and the number sign as they are. */
const inAddress = (name: string): string =>
  encodeURI(name)
    .replaceAll('(', '%28')
    .replaceAll(')', '%29')
    .replaceAll('#', '%23');

/** Whether an address can hold the name: dots alone would name another address, and half of a
 * character has no encoding. */
const isAddressable = (name: string): boolean => !/^\.+$|\p{Cs}/u.test(name);

/** Why the file cannot be put beside the others, if it cannot. */
function conflictOf(
  files: readonly Attachment[],
  { name }: NewAttachment,
): Result<void> {
  const same = files.some(one => one.name.toLowerCase() === name.toLowerCase());
  if (same) {
    return refused('duplicate_name', 'file.name', 'A file has this name.');
  }
  return files.length < MAX_PER_RECORD
    ? ok(undefined)
    : refused('other', 'file', 'The record has as many files as it can have.');
}

async function add(
  ctx: CallContext,
  place: Place,
  [recordId, file]: readonly [string, NewAttachment],
): Promise<Result<Attachment>> {
  if (!isAddressable(file.name)) {
    return refused('other', 'file.name', 'A file cannot have this name.');
  }
  const files = await filesOf(ctx, place, recordId);
  const free = files.ok ? conflictOf(files.value, file) : files;
  if (!free.ok) {
    return free;
  }
  const request = uploadOf(ctx, file, {
    path: `${pathOf(place, recordId)}/${inAddress(file.name)}`,
    operation: `${place.object}.attachments.add`,
  });
  const made = await ctx.http.json(request, Files);
  if (!made.ok) {
    return made;
  }
  const [added] = made.value.value;
  return added === undefined ? err(createError('response_invalid')) : ok(added);
}

const download =
  (place: Place): NonNullable<AttachmentHandler['download']> =>
  async (ctx, { recordId, attachmentId }) => {
    if (!isXeroId(recordId) || !isXeroId(attachmentId)) {
      return notFound();
    }
    const request = fileOf(ctx, {
      path: `${pathOf(place, recordId)}/${attachmentId}`,
      operation: `${place.object}.attachments.download`,
    });
    const found = await ctx.http.text(request);
    if (!found.ok) {
      return found;
    }
    const { headers, bodyBase64: content } = found.value;
    const contentType = headers['content-type'] ?? '';
    return content === undefined
      ? err(createError('response_invalid'))
      : ok({ content, ...(contentType === '' ? {} : { contentType }) });
  };

/** What can be done with the files of one kind of record. */
export function attachmentsOf(
  object: string,
  collection: string,
): Required<Pick<AttachmentHandler, 'list' | 'download' | 'add'>> {
  const place = { object, collection };
  return {
    list: async (ctx, recordId) => {
      const files = await filesOf(ctx, place, recordId);
      return files.ok ? ok({ items: files.value }) : files;
    },
    download: download(place),
    add: async (ctx, recordId, file) => await add(ctx, place, [recordId, file]),
  };
}
