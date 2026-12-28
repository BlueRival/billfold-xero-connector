import { RemoteId, TaxRateCreate, TaxRateUpdate } from '@billfold/server';
import type { TaxRate } from '@billfold/server';
import type {
  HttpResponse,
  JsonValue,
  Result,
} from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { taxRates } from '../../src/2.0/tax';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the demo company answered on 2026-12-28, with invented names.
const part = (Rate: number, Name = 'VAT') => ({
  Name,
  Rate,
  IsCompound: false,
  IsNonRecoverable: false,
});
const rate = (changes: Readonly<Record<string, JsonValue>> = {}) =>
  reply({
    TaxRates: [
      {
        Name: 'Reduced',
        TaxType: 'TAX001',
        ReportTaxType: 'OUTPUT',
        CanApplyToExpenses: false,
        CanApplyToRevenue: true,
        EffectiveRate: 6,
        Status: 'ACTIVE',
        TaxComponents: [part(6)],
        ...changes,
      },
    ],
  });
const refused = (Message: string) =>
  reply(
    {
      Type: 'ValidationException',
      Elements: [{ ValidationErrors: [{ Message }] }],
    },
    400,
  );
const MISSING = reply('', 404);
const WHOLE = {
  Name: 'Reduced',
  TaxType: 'TAX001',
  ReportTaxType: 'OUTPUT',
  TaxComponents: [part(6)],
};

type Write = (
  ctx: ReturnType<typeof callContext>,
) => Promise<Result<TaxRate> | undefined>;

/** What came of a write: the status, or the reason with its fields; and what was sent. */
const outcomeOf = async (answers: readonly HttpResponse[], write: Write) => {
  const { http, sent } = mockHttp(answers);
  const found = await write(callContext(http));
  if (found === undefined) {
    throw new Error('The adapter has no such write.');
  }
  return {
    came: found.ok
      ? found.value.status
      : (found.error.reason ?? found.error.code),
    paths: found.ok ? [] : (found.error.issues ?? []).map(({ path }) => path),
    bodies: sent.flatMap(({ body }) =>
      body?.kind === 'json' ? [body.value] : [],
    ),
  };
};

const create = async (input: object, answers: readonly HttpResponse[]) =>
  await outcomeOf(
    answers,
    async ctx => await taxRates.create?.(ctx, TaxRateCreate.parse(input), {}),
  );
const change = async (changes: object, answers: readonly HttpResponse[]) =>
  await outcomeOf(
    answers,
    async ctx =>
      await taxRates.update?.(
        ctx,
        RemoteId.parse('TAX001'),
        TaxRateUpdate.parse(changes),
        {},
      ),
  );

const NEW = { name: 'Low', ratePercent: '6', reportedLikeId: 'OUTPUT2' };

describe('a new tax rate', () => {
  it('takes the place in the tax return of the rate it is like', async () => {
    expect(await create(NEW, [rate(), rate()])).toEqual({
      came: 'active',
      paths: [],
      bodies: [
        {
          Name: 'Low',
          ReportTaxType: 'OUTPUT',
          TaxComponents: [{ Name: 'Low', Rate: 6 }],
        },
      ],
    });
  });

  it('sends no place where the company has none', async () => {
    const { bodies } = await create(NEW, [rate({ ReportTaxType: '' }), rate()]);
    expect(bodies).toEqual([
      { Name: 'Low', TaxComponents: [{ Name: 'Low', Rate: 6 }] },
    ]);
  });

  it('names the field when no rate has the id it is to be like', async () => {
    expect(await create(NEW, [MISSING])).toEqual({
      came: 'other',
      paths: ['reportedLikeId'],
      bodies: [],
    });
  });

  it('is refused with more decimals than Xero keeps', async () => {
    expect(await create({ ...NEW, ratePercent: '6.12345' }, [])).toEqual({
      came: 'unsupported',
      paths: ['ratePercent'],
      bodies: [],
    });
  });

  it('says when the name is taken', async () => {
    const taken = refused('Tax rate name must be unique.');
    const { came } = await create(NEW, [rate(), taken]);
    expect(came).toBe('duplicate_name');
  });
});

describe('a change of a tax rate', () => {
  it('sends the rate whole with the changes in it', async () => {
    const changes = {
      name: 'Low',
      ratePercent: '7.5',
      reportedLikeId: 'INPUT2',
    };
    const like = rate({ ReportTaxType: 'INPUT' });
    expect((await change(changes, [rate(), like, rate()])).bodies).toEqual([
      {
        Name: 'Low',
        TaxType: 'TAX001',
        ReportTaxType: 'INPUT',
        TaxComponents: [part(7.5)],
      },
    ]);
  });

  it('archives last, on its own', async () => {
    const answers = [rate(), rate(), rate({ Status: 'DELETED' })];
    expect(await change({ name: 'Low', status: 'archived' }, answers)).toEqual({
      came: 'archived',
      paths: [],
      bodies: [
        { ...WHOLE, Name: 'Low' },
        { ...WHOLE, Name: 'Low', Status: 'DELETED' },
      ],
    });
  });

  it('sends nothing to archive a rate that is archived', async () => {
    const answers = [rate({ Status: 'ARCHIVED' })];
    expect(await change({ status: 'archived' }, answers)).toEqual({
      came: 'archived',
      paths: [],
      bodies: [],
    });
  });

  it('keeps every part of a rate of several, and refuses a new percentage', async () => {
    const parts = [part(5, 'State'), part(1, 'City')];
    const several = rate({ TaxComponents: parts });
    const renamed = await change({ name: 'Low' }, [several, several]);
    expect(renamed.bodies).toEqual([
      { ...WHOLE, Name: 'Low', TaxComponents: parts },
    ]);
    expect(await change({ ratePercent: '7' }, [several])).toEqual({
      came: 'other',
      paths: ['ratePercent'],
      bodies: [],
    });
  });

  it.each([
    'Unable to edit Tax Rate as it is in use.',
    'A tax component cannot have their rate or compound status changed when the tax rate is in use.',
  ])('says when a record uses the rate: %s', async message => {
    const { came } = await change({ ratePercent: '7' }, [
      rate(),
      refused(message),
    ]);
    expect(came).toBe('record_in_use');
  });

  it('answers not_found for a rate that is not there', async () => {
    expect((await change({ name: 'Low' }, [MISSING])).came).toBe('not_found');
  });
});
