// The Organisation of a tenant as the unified CompanyInfo.
// Written from https://developer.xero.com/documentation/api/accounting/organisation:
// BaseCurrency is an ISO 4217 code and CountryCode an ISO 3166 code. map/fiscal-year.ts reads the
// financial year. Timezone is a name of Xero's own, such as PACIFICSTANDARDTIME, which time-zones.ts
// turns into an IANA name.

import { CompanyInfo, CountryCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CompanyHandler } from '@billfold/server/connector';
import { z } from 'zod';
import { YearEnd, yearStartOf } from './map/fiscal-year';
import { readOf } from './request';
import { timeZoneOf } from './time-zones';

const Organisation = z.object({
  Name: z.string(),
  LegalName: z.string().nullish(),
  BaseCurrency: z.string(),
  CountryCode: z.string().nullish(),
  TaxNumber: z.string().nullish(),
  ...YearEnd,
  Timezone: z.string().nullish(),
});
type Organisation = z.infer<typeof Organisation>;

const OrganisationResponse = z.object({
  Organisations: z.array(Organisation).readonly(),
});

const optional = (key: string, value: string | null | undefined): object =>
  value === null || value === undefined || value === '' ? {} : { [key]: value };

function companyFrom(tenantId: string, organisation: Organisation) {
  const { month, day } = yearStartOf(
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
