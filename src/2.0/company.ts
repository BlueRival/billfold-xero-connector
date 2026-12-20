// The Organisation of a tenant as the unified CompanyInfo.
// Written from https://developer.xero.com/documentation/api/accounting/organisation:
// BaseCurrency is an ISO 4217 code, CountryCode an ISO 3166 code, and FinancialYearEndDay a
// "Calendar day e.g. 0-31". The year starts the day after it ends; a day of 0, or past the end of
// its month, is read as the last day of that month. Timezone is a name of Xero's own, such as
// PACIFICSTANDARDTIME, which time-zones.ts turns into an IANA name.

import { CompanyInfo, CountryCode } from 'billfold';
import { createError, err, ok } from 'billfold/connector';
import type { CompanyHandler } from 'billfold/connector';
import { z } from 'zod';
import { classify } from './classify';
import { readOf } from './request';
import { timeZoneOf } from './time-zones';

const Organisation = z.object({
  Name: z.string(),
  LegalName: z.string().nullish(),
  BaseCurrency: z.string(),
  CountryCode: z.string().nullish(),
  TaxNumber: z.string().nullish(),
  FinancialYearEndDay: z.int().min(0).max(31),
  FinancialYearEndMonth: z.int().min(1).max(12),
  Timezone: z.string().nullish(),
});
type Organisation = z.infer<typeof Organisation>;

const OrganisationResponse = z.object({
  Organisations: z.array(Organisation).readonly(),
});

// A year with no 29 February, so that a year that ends on the last day of February starts on 1 March.
const PLAIN_YEAR = 2001;

/** The month and day a financial year starts, from the month and day it ends. */
function startOf(endMonth: number, endDay: number): readonly [number, number] {
  const monthEnd = new Date(Date.UTC(PLAIN_YEAR, endMonth, 0)).getUTCDate();
  const lastDay = endDay === 0 || endDay > monthEnd ? monthEnd : endDay;
  const start = new Date(Date.UTC(PLAIN_YEAR, endMonth - 1, lastDay + 1));
  return [start.getUTCMonth() + 1, start.getUTCDate()];
}

const optional = (key: string, value: string | null | undefined): object =>
  value === null || value === undefined || value === '' ? {} : { [key]: value };

function companyFrom(tenantId: string, organisation: Organisation) {
  const [month, day] = startOf(
    organisation.FinancialYearEndMonth,
    organisation.FinancialYearEndDay,
  );
  const country = CountryCode.safeParse(organisation.CountryCode);
  return CompanyInfo.safeParse({
    tenantId,
    name: organisation.Name,
    ...optional('legalName', organisation.LegalName),
    homeCurrency: organisation.BaseCurrency,
    ...(country.success ? { countryCode: country.data } : {}),
    ...optional('taxNumber', organisation.TaxNumber),
    ...optional('timeZone', timeZoneOf(organisation.Timezone)),
    fiscalYearStartMonth: month,
    fiscalYearStartDay: day,
  });
}

export function companyOf(): CompanyHandler {
  return {
    get: async ctx => {
      const found = await ctx.http.json(
        readOf(ctx, { path: 'Organisation', operation: 'company.get' }),
        OrganisationResponse,
        classify,
      );
      if (!found.ok) {
        return found;
      }
      const [organisation] = found.value.value.Organisations;
      const company =
        organisation === undefined
          ? undefined
          : companyFrom(ctx.tenant.tenantId, organisation);
      return company?.success === true
        ? ok(company.data)
        : err(createError('response_invalid'));
    },
  };
}
