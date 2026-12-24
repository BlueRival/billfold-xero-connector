// A user's file that loads the connector with import. It is type checked, never run.

import { connect, startSignIn } from '@billfold/server';
import type { Connector, SavedCredentials } from '@billfold/server';
import { xero } from '@billfold/xero';

export const connector: Connector = xero;

const options = { clientId: 'client-1', clientSecret: 'secret-1' };

export const signIn = async (): Promise<string | undefined> => {
  const started = await startSignIn({
    connector: xero,
    options,
    access: 'read_write',
    redirectUri: 'https://app.test/callback',
    state: 'state-1',
  });
  return started.ok ? started.value.url : undefined;
};

export const companyName = async (
  credentials: SavedCredentials,
  companyId: string,
): Promise<string | undefined> => {
  const books = await connect({
    connector: xero,
    options,
    credentials,
    companyId,
    updateCredentials: async refresh => await refresh(credentials),
  });
  if (!books.ok) {
    return undefined;
  }
  const company = await books.value.company.get();
  return company.ok ? company.value.name : undefined;
};
