// The real run: takes the packed package exactly as it would be published, checks its files
// against the allow list (bin/pack-rules.mts), installs it with core into an empty project, as a
// user does, and runs test/real/run.mjs there. That loads the package with import and with
// require, and starts a sign-in with it through core.
//
//   node bin/real-run.mts [packed file]   (with no file, it packs the package first)
//
// npm prefers its cache, and fetches from the registry only what the cache lacks: core, at the
// exact version the tests use, and zod.

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { Manifest, packProblems } from './pack-rules.mts';

const root = fileURLToPath(new URL('..', import.meta.url));

const Own = Manifest.and(
  z.object({
    devDependencies: z.object({ '@billfold/server': z.string() }),
  }),
);
const Packed = z.tuple([z.object({ filename: z.string() })]);

function npm(args: readonly string[], cwd: string): string {
  return execFileSync('npm', args, { cwd, encoding: 'utf8' });
}

// Packs the package into the folder. The build that npm runs first prints before the JSON.
function pack(folder: string): string {
  const output = npm(['pack', '--json', '--pack-destination', folder], root);
  const [{ filename }] = Packed.parse(
    JSON.parse(output.slice(output.indexOf('['))),
  );
  return join(folder, filename);
}

// The paths of the files in the packed file, without the folder that npm puts them in.
function packedFiles(file: string): readonly string[] {
  return execFileSync('tar', ['-tzf', file], { encoding: 'utf8' })
    .split('\n')
    .filter(path => path !== '')
    .map(path => path.replace(/^package\//u, ''));
}

function installAndRun(folder: string, packages: readonly string[]): void {
  writeFileSync(join(folder, 'package.json'), '{ "private": true }\n');
  const flags = [
    '--prefer-offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
  ];
  npm(['install', ...flags, ...packages], folder);
  copyFileSync(join(root, 'test', 'real', 'run.mjs'), join(folder, 'run.mjs'));
  execFileSync(process.execPath, ['run.mjs'], {
    cwd: folder,
    stdio: 'inherit',
  });
}

// The scratch folder is new and at least two levels below the root, and everything the run
// writes is in its project folder. Deletes the project folder only when it is inside the
// scratch folder, then the scratch folder, which rmdir removes only when it is empty.
function removeScratch(scratch: string, folder: string): void {
  const base = realpathSync(scratch);
  const target = realpathSync(folder);
  const deepEnough = base.split(sep).filter(part => part !== '').length >= 2;
  if (!deepEnough || !target.startsWith(`${base}${sep}`)) {
    throw new Error(`Not deleting ${target}: it is not inside ${base}.`);
  }
  rmSync(target, { recursive: true, force: true });
  rmdirSync(base);
}

function main(given: string | undefined): number {
  const own = Own.parse(
    JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
  );
  const scratch = mkdtempSync(join(tmpdir(), 'billfold-connector-'));
  const folder = join(scratch, 'project');
  mkdirSync(folder);
  try {
    const file = given === undefined ? pack(folder) : resolve(given);
    const problems = packProblems(packedFiles(file), own);
    for (const problem of problems) {
      console.error(problem);
    }
    if (problems.length > 0) {
      return 1;
    }
    const core = `@billfold/server@${own.devDependencies['@billfold/server']}`;
    installAndRun(folder, [core, file]);
    return 0;
  } finally {
    removeScratch(scratch, folder);
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv[2]);
}
