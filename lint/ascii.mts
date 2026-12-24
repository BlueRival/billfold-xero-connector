// Fails when a file of the repository has a character that is not plain ASCII: a long dash, a
// curly quote, a no-break space, a control character. `npm run lint` runs it.
// test/lint/ascii.test.mts runs the search on small pieces of text.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NOT_PLAIN = /[^\t\r\x20-\x7e]/u;

const FOUND = 'This line has a character that is not plain ASCII. Replace it.';

/** The numbers of the lines of a text that have such a character. The first line is 1. */
export function nonAsciiLines(text: string): readonly number[] {
  return text
    .split('\n')
    .flatMap((line, index) => (NOT_PLAIN.test(line) ? [index + 1] : []));
}

// The files of the repository: those git has, and new ones that git does not ignore. git
// still lists a file that was deleted and not yet staged, so those are left out.
function files(root: string): readonly string[] {
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(file => file !== '' && existsSync(join(root, file)));
}

// Prints each line that was found. Returns the exit code: 0 when there is none.
function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const found = files(root).flatMap(file =>
    nonAsciiLines(readFileSync(join(root, file), 'utf8')).map(
      line => `${file}:${String(line)}`,
    ),
  );
  for (const place of found) {
    console.error(`${place}: ${FOUND}`);
  }
  return found.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = main();
}
