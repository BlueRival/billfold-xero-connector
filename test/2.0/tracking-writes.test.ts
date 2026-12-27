import {
  RemoteId,
  TrackingCategoryCreate,
  TrackingCategoryUpdate,
  TrackingOptionCreate,
  TrackingOptionUpdate,
} from '@billfold/server';
import type { HttpResponse, JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { categoryWrites, optionWrites } from '../../src/2.0/tracking-writes';
import { callContext, mockHttp, reply } from '../mock';

const CATEGORY = 'd1000000-0000-4000-8000-000000000001';
const OPTION = 'd2000000-0000-4000-8000-000000000001';

// Shaped as the demo company answered on 2026-12-27, with invented names.
const option = (Status = 'ACTIVE', Name = 'North') => ({
  TrackingOptionID: OPTION,
  Name,
  Status,
});
const category = (
  Status = 'ACTIVE',
  Options: readonly JsonValue[] = [option()],
) =>
  reply({
    TrackingCategories: [
      {
        TrackingCategoryID: CATEGORY,
        Name: 'Region',
        Status,
        Options: [...Options],
      },
    ],
  });
const saved = (Status = 'ACTIVE', Name = 'North') =>
  reply({ Options: [option(Status, Name)] });
const refused = (Message: string) =>
  reply(
    {
      Type: 'ValidationException',
      Elements: [{ ValidationErrors: [{ Message }] }],
    },
    400,
  );
const MISSING = reply('', 404);

type Write = (
  ctx: ReturnType<typeof callContext>,
) => Promise<Awaited<ReturnType<NonNullable<typeof optionWrites.create>>>>;

/** What came of a write: the status, or the reason with its fields; and what was sent. */
const outcomeOf = async (answers: readonly HttpResponse[], write: Write) => {
  const { http, sent } = mockHttp(answers);
  const found = await write(callContext(http));
  const writes = sent.filter(({ method }) => method !== 'GET');
  return {
    came: found.ok
      ? found.value.status
      : (found.error.reason ?? found.error.code),
    paths: found.ok ? [] : (found.error.issues ?? []).map(({ path }) => path),
    calls: writes.map(
      ({ method, url }) =>
        `${method} ${url.slice(url.indexOf('/TrackingCategories'))}`,
    ),
    bodies: writes.flatMap(({ body }) =>
      body?.kind === 'json' ? [body.value] : [],
    ),
  };
};

/** The write that the adapter has. */
const must = <W>(write: W | undefined): W => {
  if (write === undefined) {
    throw new Error('The adapter has no such write.');
  }
  return write;
};

const changeOption = async (
  changes: object,
  answers: readonly HttpResponse[],
  id = OPTION,
) =>
  await outcomeOf(
    answers,
    async ctx =>
      await must(optionWrites.update)(
        ctx,
        RemoteId.parse(id),
        TrackingOptionUpdate.parse(changes),
        {},
      ),
  );

const createOption = async (answers: readonly HttpResponse[]) =>
  await outcomeOf(
    answers,
    async ctx =>
      await must(optionWrites.create)(
        ctx,
        TrackingOptionCreate.parse({ categoryId: CATEGORY, name: 'North' }),
        {},
      ),
  );

describe('a new tracking option', () => {
  it('is put in its category', async () => {
    expect(await createOption([category('ACTIVE', []), saved()])).toEqual({
      came: 'active',
      paths: [],
      calls: [`PUT /TrackingCategories/${CATEGORY}/Options`],
      bodies: [{ Name: 'North' }],
    });
  });

  it.each([
    ['is not there', MISSING, 'other'],
    ['is archived', category('ARCHIVED'), 'record_inactive'],
  ])('is not sent when the category %s', async (_name, answer, came) => {
    expect(await createOption([answer])).toEqual({
      came,
      paths: ['categoryId'],
      calls: [],
      bodies: [],
    });
  });

  it.each([
    [
      [
        category(),
        refused('For each specified tracking option the name must be unique.'),
      ],
      'duplicate_name',
    ],
    [[reply('', 403)], 'permission_denied'],
  ])('passes on a refusal', async (answers, came) => {
    expect((await createOption(answers)).came).toBe(came);
  });
});

describe('a change of a tracking option', () => {
  it('names the option when it archives it, since the answer has no name without', async () => {
    const answers = [category(), saved('ARCHIVED')];
    expect(await changeOption({ status: 'archived' }, answers)).toEqual({
      came: 'archived',
      paths: [],
      calls: [`POST /TrackingCategories/${CATEGORY}/Options/${OPTION}`],
      bodies: [{ Name: 'North', Status: 'ARCHIVED' }],
    });
  });

  it('restores first and then renames', async () => {
    const { bodies } = await changeOption({ name: 'East', status: 'active' }, [
      category('ACTIVE', [option('ARCHIVED')]),
      saved(),
      saved('ACTIVE', 'East'),
    ]);
    expect(bodies).toEqual([{ Status: 'ACTIVE' }, { Name: 'East' }]);
  });

  it('sends nothing to archive one that is archived already', async () => {
    const archived = category('ACTIVE', [option('ARCHIVED')]);
    const found = await changeOption({ status: 'archived' }, [archived]);
    expect(found).toMatchObject({ came: 'archived', calls: [] });
  });

  it.each([
    [
      'a new name of an archived one',
      { name: 'East' },
      [category('ACTIVE', [option('ARCHIVED')])],
      'record_inactive',
    ],
    [
      'to restore one of an archived category',
      { status: 'active' },
      [category('ARCHIVED')],
      'record_inactive',
    ],
    [
      'to archive one that was never used',
      { status: 'archived' },
      [
        category(),
        refused('Tracking Option cannot be archived because it is not in use.'),
      ],
      'record_unused',
    ],
    [
      'one that was deleted',
      { name: 'East' },
      [category('ACTIVE', [option('DELETED')])],
      'not_found',
    ],
    [
      'when the read fails',
      { name: 'East' },
      [reply('', 403)],
      'permission_denied',
    ],
  ])('refuses %s', async (_name, changes, answers, came) => {
    expect((await changeOption(changes, answers)).came).toBe(came);
  });
});

const changeCategory = async (
  changes: object,
  answers: readonly HttpResponse[],
) => {
  const { http, sent } = mockHttp(answers);
  const found = await must(categoryWrites.update)(
    callContext(http),
    RemoteId.parse(CATEGORY),
    TrackingCategoryUpdate.parse(changes),
    {},
  );
  return {
    came: found.ok
      ? found.value.status
      : (found.error.reason ?? found.error.code),
    bodies: sent.flatMap(({ body }) =>
      body?.kind === 'json' ? [body.value] : [],
    ),
  };
};

describe('a tracking category', () => {
  it('is made with its name', async () => {
    const { http, sent } = mockHttp([category('ACTIVE', [])]);
    const input = TrackingCategoryCreate.parse({
      name: 'Region',
      kind: 'custom',
    });
    const found = await must(categoryWrites.create)(
      callContext(http),
      input,
      {},
    );
    expect(found).toEqual({
      ok: true,
      value: { id: CATEGORY, status: 'active', name: 'Region', kind: 'custom' },
    });
    expect(sent).toMatchObject([
      { method: 'PUT', body: { value: { Name: 'Region' } } },
    ]);
  });

  it('is renamed first and then archived', async () => {
    const changes = { name: 'Area', status: 'archived' };
    const answers = [category(), category(), category('ARCHIVED', [])];
    expect(await changeCategory(changes, answers)).toEqual({
      came: 'archived',
      bodies: [{ Name: 'Area' }, { Status: 'ARCHIVED' }],
    });
  });

  it('is restored first and then renamed', async () => {
    const changes = { name: 'Area', status: 'active' };
    const answers = [category('ARCHIVED', []), category(), category()];
    expect((await changeCategory(changes, answers)).bodies).toEqual([
      { Status: 'ACTIVE' },
      { Name: 'Area' },
    ]);
  });

  it.each([
    ['one that is not there', { name: 'Area' }, [MISSING], 'not_found'],
    [
      'a new name of an archived one',
      { name: 'Area' },
      [category('ARCHIVED', [])],
      'record_inactive',
    ],
    [
      'to archive one that was never used',
      { status: 'archived' },
      [
        category(),
        refused(
          'Tracking Category cannot be archived because it is not in use.',
        ),
      ],
      'record_unused',
    ],
    [
      'a name that another one has',
      { name: 'Area' },
      [category(), refused('Please enter a unique category name.')],
      'duplicate_name',
    ],
  ])('refuses %s', async (_name, changes, answers, came) => {
    expect((await changeCategory(changes, answers)).came).toBe(came);
  });
});
