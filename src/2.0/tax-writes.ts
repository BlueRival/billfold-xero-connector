// Creates and changes tax rates.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/taxrates
// - https://raw.githubusercontent.com/XeroAPI/Xero-OpenAPI/master/xero_accounting.yaml
//   (createTaxRates, updateTaxRate)
// Demo company, 2026-12-28:
// - ReportTaxType is the place in the tax return, and a new rate needs one. A company that has none on
//   its rates sends none.
// - A change without the components answers status 500, so the rate is read and sent whole.
// - A rate with more than 4 decimals is cut off without saying so, so it is refused here.
// - The percentage and the place in the return of a rate that a record uses cannot change, drafts
//   included. The name can.
// - Status DELETED archives a rate that is used and deletes one that is not. Both are still read, and
//   ACTIVE answers status 200 and brings neither back. A name in the same call is dropped, so the
//   status goes last, on its own.

import type { TaxRate, TaxRateUpdate } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { given } from './map/body';
import type { Body } from './map/body';
import { TaxRates, XeroTaxRate, taxRateFrom } from './map/tax-rate';
import { readOne } from './reads';
import type { Listed } from './reads';
import { send, sendSteps } from './writes';

const PATH = 'TaxRates';
const MAX_DECIMALS = 4;

/** A rate as Xero has it, with the record it is. */
interface Held {
  readonly rate: XeroTaxRate;
  readonly record: TaxRate;
}

const OneRate: z.ZodType<Listed<Held>> = z
  .object({ TaxRates: z.array(XeroTaxRate) })
  .transform(({ TaxRates: found }) => ({
    records: found.map(rate => {
      const record = taxRateFrom(rate);
      return typeof record === 'object' ? { rate, record } : record;
    }),
  }));

const readRate = async (
  ctx: CallContext,
  id: string,
  operation: string,
): Promise<Result<Held>> =>
  await readOne(ctx, `${PATH}/${encodeURIComponent(id)}`, {
    operation,
    schema: OneRate,
  });

/** The place in the tax return of another rate: empty when that one has none. */
async function placeOf(
  ctx: CallContext,
  likeId: string,
  operation: string,
): Promise<Result<string>> {
  const like = await readRate(ctx, likeId, operation);
  if (like.ok) {
    return ok(like.value.rate.ReportTaxType ?? '');
  }
  const issues = [
    { path: 'reportedLikeId', message: 'No tax rate has this id.' },
  ];
  return like.error.code === 'not_found'
    ? err(createError('rejected', { reason: 'other', issues }))
    : like;
}

const refusedRate = (code: 'unsupported' | 'rejected', message: string) => {
  const issues = [{ path: 'ratePercent', message }];
  return err(
    createError(
      code,
      code === 'rejected' ? { reason: 'other', issues } : { issues },
    ),
  );
};

const isTooLong = (ratePercent = ''): boolean =>
  (ratePercent.split('.')[1] ?? '').length > MAX_DECIMALS;
const TOO_LONG = refusedRate(
  'unsupported',
  'Give a percentage with at most 4 decimals.',
);
const IN_PARTS = refusedRate(
  'rejected',
  'This tax rate is the sum of several, so its percentage cannot change.',
);

type Components = NonNullable<XeroTaxRate['TaxComponents']>;

/** The components with the new percentage, which only a rate of one component can take. */
function componentsWith(
  components: Components,
  ratePercent: string | undefined,
): Result<readonly Body[]> {
  if (ratePercent !== undefined && components.length !== 1) {
    return IN_PARTS;
  }
  return ok(
    components.map(({ Rate, ...rest }) =>
      given({
        ...rest,
        Rate: ratePercent === undefined ? Rate : Number(ratePercent),
      }),
    ),
  );
}

const reportedAt = (place: string | null | undefined): Body =>
  given({ ReportTaxType: place === '' ? undefined : (place ?? undefined) });

/** The rate as it is to be, whole. */
async function changed(
  ctx: CallContext,
  rate: XeroTaxRate,
  { name = rate.Name, ratePercent, reportedLikeId }: TaxRateUpdate,
): Promise<Result<Body>> {
  const components = componentsWith(rate.TaxComponents ?? [], ratePercent);
  if (!components.ok) {
    return components;
  }
  const place =
    reportedLikeId === undefined
      ? ok(rate.ReportTaxType)
      : await placeOf(ctx, reportedLikeId, 'tax_rate.update');
  return place.ok
    ? ok({
        Name: name,
        TaxType: rate.TaxType,
        ...reportedAt(place.value),
        TaxComponents: components.value,
      })
    : place;
}

/** The bodies of a change, in the order they are sent. */
const stepsOf = (
  current: TaxRate,
  { status, ...fields }: TaxRateUpdate,
  body: Body,
): readonly Body[] => [
  ...(Object.keys(fields).length === 0 ? [] : [body]),
  ...(status === 'archived' && current.status === 'active'
    ? [{ ...body, Status: 'DELETED' }]
    : []),
];

export const taxRateWrites: Pick<HandlerOf<'tax_rate'>, 'create' | 'update'> = {
  create: async (ctx, { name, ratePercent, reportedLikeId }, options) => {
    const operation = 'tax_rate.create';
    if (isTooLong(ratePercent)) {
      return TOO_LONG;
    }
    const place =
      reportedLikeId === undefined
        ? ok('')
        : await placeOf(ctx, reportedLikeId, operation);
    if (!place.ok) {
      return place;
    }
    const body = {
      Name: name,
      ...reportedAt(place.value),
      TaxComponents: [{ Name: name, Rate: Number(ratePercent) }],
    };
    const create = { method: 'PUT', path: PATH, operation, body } as const;
    return await send(ctx, { ...create, ...options }, TaxRates);
  },
  update: async (ctx, id, changes) => {
    const operation = 'tax_rate.update';
    if (isTooLong(changes.ratePercent)) {
      return TOO_LONG;
    }
    const current = await readRate(ctx, id, operation);
    if (!current.ok) {
      return current;
    }
    const { rate, record } = current.value;
    const body = await changed(ctx, rate, changes);
    return body.ok
      ? await sendSteps(ctx, [record, stepsOf(record, changes, body.value)], {
          path: PATH,
          operation,
          schema: TaxRates,
        })
      : body;
  },
};
