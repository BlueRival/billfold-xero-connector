import { Capabilities } from '@billfold/server';
import { Credentials, capabilitiesOf } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { xero } from '../../src';
import { adapterOf } from '../../src/2.0';
import { granted } from '../../src/2.0/inspect';
import { SETTINGS, callContext, mockHttp } from '../mock';

const ALL = capabilitiesOf(adapterOf());
const typesOf = (scopes: readonly string[] | undefined) =>
  Object.keys(granted(ALL, scopes).objects).toSorted((a, b) =>
    a.localeCompare(b),
  );

const reportsOf = (scopes: readonly string[]) =>
  Object.keys(granted(ALL, scopes).reports);

const operationsOf = (scope: string) =>
  granted(ALL, [scope]).objects.contact?.operations;

describe('what a Xero connection may read', () => {
  it('keeps every type when the scopes are not known', () => {
    expect(typesOf(undefined)).toEqual(
      Object.keys(ALL.objects).toSorted((a, b) => a.localeCompare(b)),
    );
  });

  it('keeps only contacts with the contacts scope', () => {
    expect(typesOf(['offline_access', 'accounting.contacts.read'])).toEqual([
      'contact',
    ]);
  });

  it('keeps the settings types with the settings scope', () => {
    expect(typesOf(['accounting.settings'])).toEqual([
      'account',
      'item',
      'tax_rate',
      'tracking_category',
      'tracking_option',
    ]);
  });

  it('keeps a report only with the scopes of every report it reads and the settings scope', () => {
    const settings = 'accounting.settings.read';
    const trial = 'accounting.reports.trialbalance.read';
    const profit = 'accounting.reports.profitandloss.read';
    expect(reportsOf([trial, profit])).toEqual([]);
    expect(reportsOf([trial, settings])).toEqual([]);
    expect(reportsOf([profit, settings])).toEqual([]);
    expect(reportsOf([trial, profit, settings])).toEqual([
      'trial_balance',
      'profit_and_loss',
      'balance_sheet',
    ]);
    expect(Object.keys(granted(ALL, undefined).reports)).toEqual([
      'trial_balance',
      'profit_and_loss',
      'balance_sheet',
      'aged_receivables',
      'aged_payables',
    ]);
  });

  it('keeps an aged report only with the scopes of every record core computes it from', () => {
    const records = [
      'accounting.invoices.read',
      'accounting.payments.read',
      'accounting.contacts.read',
    ];
    expect(reportsOf(records)).toEqual([]);
    expect(reportsOf([...records, 'accounting.settings.read'])).toEqual([
      'aged_receivables',
      'aged_payables',
    ]);
    expect(
      reportsOf(['accounting.settings.read', ...records.slice(1)]),
    ).toEqual([]);
  });

  it('keeps documents only with the settings scope as well', () => {
    const invoices = 'accounting.invoices.read';
    expect(typesOf([invoices])).toEqual([]);
    expect(typesOf([invoices, 'accounting.settings.read'])).toEqual(
      expect.arrayContaining([
        'bill',
        'credit_note',
        'invoice',
        'vendor_credit',
      ]),
    );
  });

  it('keeps manual journals only with the settings scope as well', () => {
    const journals = 'accounting.manualjournals.read';
    expect(typesOf([journals])).toEqual([]);
    expect(typesOf([journals, 'accounting.settings.read'])).toContain(
      'journal_entry',
    );
  });

  it('keeps a type that needs no scope', () => {
    const extra = {
      ...ALL,
      objects: { ...ALL.objects, ledger_line: ALL.objects.account },
    };
    expect(Object.keys(granted(Capabilities.parse(extra), []).objects)).toEqual(
      ['ledger_line'],
    );
  });

  it('keeps only the reads of a type whose scope was granted read only', () => {
    expect(operationsOf('accounting.contacts.read')).toEqual(['list', 'get']);
    expect(operationsOf('accounting.contacts')).toEqual([
      'list',
      'get',
      'create',
      'update',
    ]);
  });

  it.each([
    [['accounting.contacts'], undefined],
    [
      ['accounting.contacts', 'accounting.attachments.read'],
      ['list', 'download'],
    ],
    [
      ['accounting.contacts.read', 'accounting.attachments'],
      ['list', 'download', 'add'],
    ],
  ])('with the scopes %j, files can be %j', (scopes, operations) => {
    const { contact } = granted(ALL, scopes).objects;
    expect(contact?.attachments?.operations).toEqual(operations);
    expect(contact?.operations).toContain('list');
  });

  it('has no files where Xero keeps none, whatever is granted', () => {
    const { item } = granted(ALL, [
      'accounting.settings',
      'accounting.attachments.read',
    ]).objects;
    expect(item).not.toHaveProperty('attachments');
  });

  it('inspects a connection by its granted scopes', async () => {
    const connected = xero.configure(SETTINGS);
    if (!connected.ok) {
      throw new Error('The settings were refused.');
    }
    const ctx = {
      ...callContext(mockHttp([]).http),
      credentials: Credentials.parse({
        accessToken: 'access-1',
        accessTokenExpiresAt: '2026-01-01T01:00:00.000Z',
        scopes: ['accounting.contacts'],
        attributes: {},
      }),
    };
    const found = await connected.value.inspect(ctx);
    expect(found.ok && found.value.adapterId).toBe('2.0');
    expect(found.ok && Object.keys(found.value.capabilities.objects)).toEqual([
      'contact',
    ]);
  });
});
