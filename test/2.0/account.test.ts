import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { accounts } from '../../../../connectors/xero/src/2.0/account';
import { callContext, mockHttp, reply } from '../mock';

// Shaped as the Accounts answer of a sandbox call, 2026-12-20, with invented values.
const account = (fields: Readonly<Record<string, JsonValue>>) => ({
  AccountID: 'a1000000-0000-4000-8000-000000000001',
  Code: '090',
  Name: 'Operating Account',
  Status: 'ACTIVE',
  ...fields,
});

const types = async (records: readonly JsonValue[]) => {
  const { http } = mockHttp([reply({ Accounts: [...records] })]);
  if (accounts.list === undefined) {
    throw new Error('The adapter has no list of accounts.');
  }
  const found = await accounts.list(callContext(http), {
    includeArchived: true,
  });
  return found.ok ? found.value.items.map(({ type }) => type) : undefined;
};

describe('the accounts of a Xero organisation', () => {
  it('narrows a type by the kind of bank account or the system account', async () => {
    expect(
      await types([
        account({ Type: 'BANK', BankAccountType: 'CREDITCARD' }),
        account({ Type: 'BANK', BankAccountType: 'BANK' }),
        account({ Type: 'CURRENT', SystemAccount: 'DEBTORS' }),
        account({ Type: 'CURRLIAB', SystemAccount: 'CREDITORS' }),
        account({ Type: 'CURRLIAB' }),
      ]),
    ).toEqual([
      'credit_card',
      'bank',
      'accounts_receivable',
      'accounts_payable',
      'current_liability',
    ]);
  });

  it('leaves out an account whose type or status has no unified equivalent', async () => {
    expect(
      await types([
        account({ Type: 'PAYGLIABILITY' }),
        account({ Type: 'EXPENSE', Status: 'DELETED' }),
      ]),
    ).toEqual([]);
  });
});
