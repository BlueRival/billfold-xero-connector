// Keeps the saved credentials of a sign-in in a file, as core gave them. Xero replaces the
// refresh token on each refresh, so the file is written again after each one.

import { readFile, rename, writeFile } from 'node:fs/promises';
import { SavedCredentials } from '@billfold/server';

export async function readSaved(path: string): Promise<SavedCredentials> {
  return SavedCredentials.parse((await readFile(path, 'utf8')).trim());
}

/** Writes the file whole or not at all, so a failed write never loses the refresh token. */
export async function writeSaved(
  path: string,
  saved: SavedCredentials,
): Promise<void> {
  const next = `${path}.next`;
  await writeFile(next, `${saved}\n`, { mode: 0o600 });
  await rename(next, path);
}
