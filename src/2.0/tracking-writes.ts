// Creates and changes tracking categories and their options.
// Written from:
// - https://developer.xero.com/documentation/api/accounting/trackingcategories
// - https://raw.githubusercontent.com/XeroAPI/Xero-OpenAPI/master/xero_accounting.yaml
//   (createTrackingCategory, updateTrackingCategory, createTrackingOptions, updateTrackingOptions)
// Demo company, 2026-12-27:
// - Only a category or an option that a posted record uses can be archived.
// - The name of an archived one cannot be changed, also not in the call that restores it. A category
//   takes no name in the call that archives it. An option does, and without one the answer has none.
// - Restoring a category restores all of its options.
// - An option can be added to an archived category, where it is archived from the start, so that is
//   refused here. Archiving an option again answers status 500, so that is not sent.
// - Two categories can be active at once.

import type {
  RecordStatus,
  TrackingCategory,
  TrackingCategoryUpdate,
  TrackingOption,
  TrackingOptionUpdate,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import type { Body } from './map/body';
import { LEFT_OUT } from './map/common';
import {
  Categories,
  Category,
  Option,
  optionsFrom,
} from './map/tracking-setup';
import { readById, recordOf } from './reads';
import type { Listed } from './reads';
import { readOf } from './request';
import type { Write } from './request';
import { send } from './writes';

const PATH = 'TrackingCategories';

/** The answer to a write of an option, which does not name the category. */
const optionIn = (category: Category): z.ZodType<Listed<TrackingOption>> =>
  z.object({ Options: z.array(Option) }).transform(({ Options }) => ({
    records: optionsFrom({ ...category, Options }),
  }));

/** Whether a change is of the name of something that is archived and stays so. */
const isLost = (
  current: RecordStatus,
  { name, status }: TrackingOptionUpdate,
): boolean =>
  current === 'archived' && status !== 'active' && name !== undefined;

const inactive = (path: string, message: string) =>
  err(
    createError('rejected', {
      reason: 'record_inactive',
      issues: [{ path, message }],
    }),
  );
const LOST = inactive('name', 'The name cannot change while it is archived.');

const nameOf = ({ name }: TrackingOptionUpdate): readonly Body[] =>
  name === undefined ? [] : [{ Name: name }];

/** The bodies of a change of a category, in the order they are sent. */
function categorySteps(
  current: TrackingCategory,
  changes: TrackingCategoryUpdate,
): readonly Body[] {
  const { name, status = current.status } = changes;
  const names = nameOf(name === undefined ? {} : { name });
  const moves =
    status === current.status ? [] : [{ Status: status.toUpperCase() }];
  return status === 'active' ? [...moves, ...names] : [...names, ...moves];
}

/** The bodies of a change of an option, in the order they are sent. */
function optionSteps(
  current: TrackingOption,
  changes: TrackingOptionUpdate,
): readonly Body[] {
  const { name = current.name, status = current.status } = changes;
  if (status === current.status) {
    return nameOf(changes);
  }
  return status === 'archived'
    ? [{ Name: name, Status: 'ARCHIVED' }]
    : [{ Status: 'ACTIVE' }, ...nameOf(changes)];
}

/** Sends each step, and answers the record as the last one left it. */
async function sendSteps<R>(
  ctx: CallContext,
  [current, steps]: readonly [R, readonly Body[]],
  {
    schema,
    ...write
  }: Omit<Write, 'method' | 'body'> & {
    readonly schema: z.ZodType<Listed<R>>;
  },
): Promise<Result<R>> {
  let record: Result<R> = ok(current);
  for (const body of steps) {
    record = await send(ctx, { ...write, method: 'POST', body }, schema);
    if (!record.ok) {
      return record;
    }
  }
  return record;
}

export const categoryWrites: Pick<
  HandlerOf<'tracking_category'>,
  'create' | 'update'
> = {
  create: async (ctx, { name }, options) => {
    const operation = 'tracking_category.create';
    const body = { Name: name };
    const create = { method: 'PUT', path: PATH, operation, body } as const;
    return await send(ctx, { ...create, ...options }, Categories);
  },
  update: async (ctx, id, changes) => {
    const operation = 'tracking_category.update';
    const schema = Categories;
    const current = await readById(ctx, [PATH, id], { operation, schema });
    if (!current.ok) {
      return current;
    }
    if (isLost(current.value.status, changes)) {
      return LOST;
    }
    const steps = categorySteps(current.value, changes);
    const path = `${PATH}/${id}`;
    return await sendSteps(ctx, [current.value, steps], {
      path,
      operation,
      schema,
    });
  },
};

/** One category as Xero has it. */
const OneCategory: z.ZodType<Listed<Category>> = z
  .object({ TrackingCategories: z.array(Category) })
  .transform(({ TrackingCategories }) => ({ records: TrackingCategories }));

/** The category that a new option goes in, refused when it is not there or not in use. */
async function categoryFor(
  ctx: CallContext,
  id: string,
): Promise<Result<Category>> {
  const found = await readById(ctx, [PATH, id], {
    operation: 'tracking_option.create',
    schema: OneCategory,
  });
  const path = 'categoryId';
  if (!found.ok) {
    const issues = [{ path, message: 'No tracking category has this id.' }];
    return found.error.code === 'not_found'
      ? err(createError('rejected', { reason: 'other', issues }))
      : found;
  }
  return found.value.Status === 'ACTIVE'
    ? found
    : inactive(path, 'This tracking category is archived.');
}

/** An option with the category that holds it. */
interface Held {
  readonly category: Category;
  readonly option: TrackingOption;
}

const heldBy = (category: Category): readonly Held[] =>
  optionsFrom(category).flatMap(option =>
    typeof option === 'object' ? [{ category, option }] : [],
  );

const holding = (id: string): z.ZodType<Listed<Held>> =>
  z
    .object({ TrackingCategories: z.array(Category) })
    .transform(({ TrackingCategories }) => {
      const held = TrackingCategories.flatMap(heldBy);
      return { records: [held.find(one => one.option.id === id) ?? LEFT_OUT] };
    });

async function changeOption(
  ctx: CallContext,
  id: string,
  changes: TrackingOptionUpdate,
): Promise<Result<TrackingOption>> {
  const operation = 'tracking_option.update';
  const query = { includeArchived: 'true' };
  const request = readOf(ctx, { path: PATH, operation, query });
  const answer = await ctx.http.json(request, holding(id));
  const found = recordOf(answer.ok ? ok(answer.value.value) : answer);
  if (!found.ok) {
    return found;
  }
  const { category, option } = found.value;
  if (isLost(option.status, changes)) {
    return LOST;
  }
  if (changes.status === 'active' && category.Status !== 'ACTIVE') {
    return inactive('status', 'The tracking category of it is archived.');
  }
  return await sendSteps(ctx, [option, optionSteps(option, changes)], {
    path: `${PATH}/${category.TrackingCategoryID}/Options/${id}`,
    operation,
    schema: optionIn(category),
  });
}

export const optionWrites: Pick<
  HandlerOf<'tracking_option'>,
  'create' | 'update'
> = {
  create: async (ctx, { categoryId, name }, options) => {
    const category = await categoryFor(ctx, categoryId);
    if (!category.ok) {
      return category;
    }
    const write = {
      method: 'PUT',
      path: `${PATH}/${categoryId}/Options`,
      operation: 'tracking_option.create',
      body: { Name: name },
      ...options,
    } as const;
    return await send(ctx, write, optionIn(category.value));
  },
  update: async (ctx, id, changes) => await changeOption(ctx, id, changes),
};
