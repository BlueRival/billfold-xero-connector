import { describe, expect, it } from 'vitest';
import {
  CASH,
  CHART,
  RENT,
  RETAINED,
  SALES,
  account,
  accounts,
  balance,
  organisation,
  profit,
  profitOf,
  trial,
  trialOf,
} from './report-mocks';
import { reply } from '../mock';

// Shaped as the answers of a UK demo company call, 2026-12-23, with invented ids and amounts. The
// profit and loss there has one row for all currency gains, whose id is no account.
const GROUP = 'FXGROUPID';
const BANK = 'a1000000-0000-4000-8000-000000000005';
const REALISED = 'a1000000-0000-4000-8000-000000000006';
const UNREALISED = 'a1000000-0000-4000-8000-000000000007';

const UK = organisation(3, 31);
const UK_CHART = accounts([
  ...CHART,
  account(BANK, 'EXPENSE', 'BANKCURRENCYGAIN'),
  account(REALISED, 'EXPENSE', 'REALISEDCURRENCYGAIN'),
  account(UNREALISED, 'EXPENSE', 'UNREALISEDCURRENCYGAIN'),
]);
const EMPTY = trial([]);

const datesOf = (
  sent: Awaited<ReturnType<typeof profitOf>>['sent'],
): readonly (string | undefined)[] =>
  sent
    .filter(({ url }) => url.endsWith('/TrialBalance'))
    .map(({ query }) => query?.['date']);

describe('the currency gains of a Xero report', () => {
  it('are split between their accounts by the trial balance of the last day', async () => {
    const { found, sent } = await profitOf(
      [
        UK,
        UK_CHART,
        profit([
          [RENT, '10.00'],
          [GROUP, '-22.50'],
        ]),
        trial([
          [CASH, '99.00', ''],
          [REALISED, '', '10.50'],
          [UNREALISED, '', '15.00'],
          [BANK, '3.00', ''],
        ]),
      ],
      { from: '2026-04-01', to: '2026-11-30' },
    );
    expect(found).toEqual({
      balances: [
        balance(RENT, 1000),
        balance(REALISED, -1050),
        balance(UNREALISED, -1500),
        balance(BANK, 300),
      ],
    });
    expect(datesOf(sent)).toEqual(['2026-11-30']);
    expect(sent.at(-1)?.operation).toBe('report.profit_and_loss');
  });

  it('leave out what the financial year held before the period', async () => {
    const { found, sent } = await profitOf(
      [
        UK,
        UK_CHART,
        profit([[GROUP, '-4.00']]),
        trial([[REALISED, '', '10.00']]),
        trial([[REALISED, '', '6.00']]),
      ],
      { from: '2026-06-01', to: '2026-11-30' },
    );
    expect(found).toEqual({ balances: [balance(REALISED, -400)] });
    expect(datesOf(sent)).toEqual(['2026-11-30', '2026-05-31']);
  });

  it('add up over the financial years of the period', async () => {
    const { found, sent } = await profitOf(
      [
        UK,
        UK_CHART,
        profit([[GROUP, '-9.00']]),
        trial([[REALISED, '', '5.00']]),
        trial([[BANK, '', '7.00']]),
        trial([[BANK, '', '3.00']]),
      ],
      { from: '2026-01-01', to: '2026-11-30' },
    );
    expect(found).toEqual({
      balances: [balance(REALISED, -500), balance(BANK, -400)],
    });
    expect(datesOf(sent)).toEqual(['2026-11-30', '2026-03-31', '2025-12-31']);
  });

  it('are split when they add up to nothing', async () => {
    const { found } = await profitOf(
      [
        UK,
        UK_CHART,
        profit([[GROUP, '0.00']]),
        trial([
          [REALISED, '', '5.00'],
          [UNREALISED, '5.00', ''],
        ]),
      ],
      { from: '2026-04-01', to: '2026-11-30' },
    );
    expect(found).toEqual({
      balances: [balance(REALISED, -500), balance(UNREALISED, 500)],
    });
  });

  it('go back in a trial balance to the first year with a balance', async () => {
    const { found, sent } = await trialOf(
      [
        UK,
        UK_CHART,
        trial([
          [CASH, '30.00', ''],
          [RETAINED, '', '30.00'],
        ]),
        profit([
          [SALES, '18.00'],
          [GROUP, '-12.00'],
        ]),
        trial([[REALISED, '', '8.00']]),
        trial([[UNREALISED, '', '4.00']]),
        EMPTY,
      ],
      { fiscalYearStart: '2026-04-01' },
    );
    expect(found).toEqual({
      balances: [
        balance(CASH, 3000),
        balance(SALES, -1800),
        balance(REALISED, -800),
        balance(UNREALISED, -400),
      ],
    });
    expect(datesOf(sent)).toEqual([
      '2026-11-30',
      '2026-03-31',
      '2025-03-31',
      '2024-03-31',
    ]);
  });

  it('are read on the basis of the report', async () => {
    const { sent } = await profitOf(
      [
        UK,
        UK_CHART,
        profit([[GROUP, '-1.00']]),
        trial([[REALISED, '', '1.00']]),
      ],
      { basis: 'cash', from: '2026-04-01' },
    );
    expect(sent.at(-1)?.query).toEqual({
      date: '2026-11-30',
      paymentsOnly: 'true',
    });
  });

  it('may differ by a rounding, but by no more', async () => {
    const answers = async (shown: string) =>
      await profitOf(
        [
          UK,
          UK_CHART,
          profit([[GROUP, shown]]),
          trial([[REALISED, '', '5.00']]),
        ],
        { from: '2026-04-01' },
      );
    expect((await answers('-5.02')).found).toEqual({
      balances: [balance(REALISED, -500)],
    });
    expect((await answers('-5.03')).found).toBe('response_invalid');
  });

  it('pass on a refusal of either trial balance', async () => {
    const calls = [
      UK,
      UK_CHART,
      profit([[GROUP, '-4.00']]),
      trial([[REALISED, '', '10.00']]),
    ];
    const period = { from: '2026-06-01', to: '2026-11-30' };
    const first = await profitOf(
      [...calls.slice(0, 3), reply({}, 401)],
      period,
    );
    const second = await profitOf([...calls, reply({}, 401)], period);
    const earlier = await trialOf(
      [UK, UK_CHART, EMPTY, profit([[GROUP, '-4.00']]), reply({}, 401)],
      { fiscalYearStart: '2026-04-01' },
    );
    expect([first.found, second.found, earlier.found]).toEqual([
      'auth_required',
      'auth_required',
      'auth_required',
    ]);
  });
});
