import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { companyOf } from '../../../../connectors/xero/src/2.0/company';
import { instantFrom } from '../../../../connectors/xero/src/2.0/dates';
import { callContext, mockHttp, reply } from '../mock';

const TENANT = '0e8a5d40-2c3d-4b7a-9f1e-6a2b3c4d5e6f';

// Shaped as the Organisation answer of a sandbox call, 2026-12-20, with invented values.
const organisation = (fields: Readonly<Record<string, JsonValue>> = {}) => ({
  Organisations: [
    {
      Name: 'Northwind Bakery',
      LegalName: 'Northwind Bakery Ltd',
      BaseCurrency: 'NZD',
      CountryCode: 'NZ',
      TaxNumber: '123-456-789',
      FinancialYearEndDay: 31,
      FinancialYearEndMonth: 3,
      Timezone: 'NEWZEALANDSTANDARDTIME',
      ...fields,
    },
  ],
});

const read = async (body: JsonValue, status = 200) => {
  const { http, sent } = mockHttp([reply(body, status)]);
  const found = await companyOf().get(callContext(http));
  return { found, sent };
};

describe('the company of a Xero connection', () => {
  it('reads the organisation of the tenant', async () => {
    const { found, sent } = await read(organisation());
    expect(sent).toEqual([
      {
        method: 'GET',
        url: 'https://api.xero.com/api.xro/2.0/Organisation',
        headers: { accept: 'application/json', 'xero-tenant-id': TENANT },
        operation: 'company.get',
        retrySafe: true,
      },
    ]);
    expect(found).toEqual({
      ok: true,
      value: {
        tenantId: TENANT,
        name: 'Northwind Bakery',
        legalName: 'Northwind Bakery Ltd',
        homeCurrency: 'NZD',
        countryCode: 'NZ',
        taxNumber: '123-456-789',
        timeZone: 'Pacific/Auckland',
        fiscalYearStartMonth: 4,
        fiscalYearStartDay: 1,
      },
    });
  });

  it.each([
    ['PACIFICSTANDARDTIME(MEXICO)', 'America/Tijuana'],
    ['UTC+12', 'Etc/GMT-12'],
    ['UTC11', 'Etc/GMT+11'],
  ])('reads the time zone %s as %s', async (name, zone) => {
    const { found } = await read(organisation({ Timezone: name }));
    expect(found.ok && found.value.timeZone).toBe(zone);
  });

  it.each([['KAMCHATKASTANDARDTIME'], [null], ['']])(
    'leaves out a time zone of %s, which has no IANA name',
    async name => {
      const { found } = await read(organisation({ Timezone: name }));
      expect(found.ok && 'timeZone' in found.value).toBe(false);
    },
  );

  it.each([
    [31, 12, 1, 1],
    [28, 2, 3, 1],
    [29, 2, 3, 1],
    [15, 6, 6, 16],
    [0, 6, 7, 1],
  ])(
    'starts the year after an end on day %i of month %i',
    async (day, month, startMonth, startDay) => {
      const { found } = await read(
        organisation({
          FinancialYearEndDay: day,
          FinancialYearEndMonth: month,
        }),
      );
      expect(
        found.ok && [
          found.value.fiscalYearStartMonth,
          found.value.fiscalYearStartDay,
        ],
      ).toEqual([startMonth, startDay]);
    },
  );

  it('leaves out what the organisation does not have', async () => {
    const { found } = await read(
      organisation({
        LegalName: null,
        TaxNumber: null,
        Timezone: null,
        CountryCode: 'XX9',
      }),
    );
    expect(found.ok && Object.keys(found.value)).toEqual([
      'tenantId',
      'name',
      'homeCurrency',
      'fiscalYearStartMonth',
      'fiscalYearStartDay',
    ]);
  });

  it('hands on a refusal, and refuses an answer with no organisation', async () => {
    expect((await read({}, 401)).found).toMatchObject({
      ok: false,
      error: { code: 'auth_required' },
    });
    expect((await read({ Organisations: [] })).found).toMatchObject({
      ok: false,
      error: { code: 'response_invalid' },
    });
    expect(
      (await read(organisation({ BaseCurrency: 'dollars' }))).found,
    ).toMatchObject({ ok: false, error: { code: 'response_invalid' } });
  });
});

describe('the times of the Accounting API', () => {
  it.each([
    ['/Date(1797284461120)/', '2026-12-14T21:41:01.120Z'],
    ['/Date(1280534400000+0000)/', '2010-07-31T00:00:00.000Z'],
    ['/Date(1280534400000+1300)/', '2010-07-31T00:00:00.000Z'],
  ])('reads %s as the instant it names', (text, instant) => {
    expect(instantFrom(text)).toBe(instant);
  });

  it('reads nothing from a text in another form', () => {
    expect(instantFrom('2026-12-15')).toBeUndefined();
  });
});
