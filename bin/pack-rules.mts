// What may be in the packed package: the paths that "files" in package.json names, the files
// npm always adds, and every file that "exports" names. From npm's documentation of
// package.json, section "files" (docs/content/configuring-npm/package-json.md in npm 11):
// package.json, README and LICENSE or LICENCE, in any case and with any extension, are
// always included. The package has no "bin", and its "main" is inside dist.
// test/bin/pack-rules.test.mts runs the check on made-up lists.

import { z } from 'zod';

const Conditions = z
  .object({ types: z.string(), default: z.string() })
  .readonly();
const Target = z.union([
  z.string(),
  z.object({ import: Conditions, require: Conditions }).readonly(),
]);

export const Manifest = z
  .object({
    files: z.array(z.string()).readonly(),
    exports: z.record(z.string(), Target).readonly(),
  })
  .readonly();
export type Manifest = z.infer<typeof Manifest>;

const ALWAYS = /^(?:package\.json|(?:readme|licen[cs]e)(?:\..*)?)$/iu;

// The files each export names, without their leading "./".
function exportedFiles(manifest: Manifest): readonly string[] {
  return Object.values(manifest.exports)
    .flatMap(target =>
      typeof target === 'string'
        ? [target]
        : [
            target.import.types,
            target.import.default,
            target.require.types,
            target.require.default,
          ],
    )
    .map(file => file.replace(/^\.\//u, ''));
}

/** What is wrong with the files of a packed package, one sentence each. */
export function packProblems(
  packed: readonly string[],
  manifest: Manifest,
): readonly string[] {
  const allowed = (file: string): boolean =>
    ALWAYS.test(file) ||
    manifest.files.some(path => file === path || file.startsWith(`${path}/`));
  const stray = packed
    .filter(file => !allowed(file))
    .map(file => `${file} is in the package, but "files" does not allow it.`);
  const missing = exportedFiles(manifest)
    .filter(file => !packed.includes(file))
    .map(file => `"exports" names ./${file}, but it is not in the package.`);
  return [...stray, ...missing];
}
