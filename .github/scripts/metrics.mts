// Keeps .github/metrics.json in step with the tests. Run after npm test, from the root of the
// repository; npm test leaves its coverage summary and its JSON report in coverage/.
//
//   write  records what the test run measured in the file, with the lint problems and the known
//          vulnerabilities from the reports npm run metrics leaves in coverage/ (npm run
//          metrics does this).
//   check  fails when the file no longer holds the coverage the run measured, and notes the
//          test count and the test time against the file (CI does this).

import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { parseWith } from './parse.mts';
import {
  METRICS_FILE,
  measuredMetrics,
  metricsFileSchema,
  staleCoverage,
  testReport,
} from './metrics-rules.mts';

const SUMMARY_FILE = 'coverage/coverage-summary.json';
const REPORT_FILE = 'coverage/tests.json';
const LINT_FILE = 'coverage/lint.json';
const AUDIT_FILE = 'coverage/audit.json';
const USAGE = 'Usage: node .github/scripts/metrics.mts write|check';

const MAX_TESTS = 1_000_000;

const percent = z.number().min(0).max(100);
const count = z.number().int().min(0).max(MAX_TESTS);

const total = z.object({ pct: percent });

const summarySchema = z.object({
  total: z.object({
    lines: total,
    branches: total,
    functions: total,
    statements: total,
  }),
});

const reportSchema = z.object({
  numTotalTests: count,
  testResults: z
    .array(
      z.object({
        assertionResults: z
          .array(z.object({ duration: z.number().min(0).nullish() }))
          .max(MAX_TESTS),
      }),
    )
    .max(MAX_TESTS),
});

const MAX_TEXT = 100;

// oxlint -f json: one entry per problem.
const lintSchema = z.object({
  diagnostics: z
    .array(z.object({ severity: z.string().max(MAX_TEXT) }))
    .max(MAX_TESTS),
});

// npm audit --json.
const auditSchema = z.object({
  metadata: z.object({ vulnerabilities: z.object({ total: count }) }),
});

const readText = (file: string): string => readFileSync(file, 'utf8');

try {
  const action = process.argv[2];
  if (action !== 'write' && action !== 'check') {
    throw new Error(USAGE);
  }
  const measured = measuredMetrics(
    parseWith(
      summarySchema,
      JSON.parse(readText(SUMMARY_FILE)),
      `${SUMMARY_FILE} is not a coverage summary`,
    ),
    parseWith(
      reportSchema,
      JSON.parse(readText(REPORT_FILE)),
      `${REPORT_FILE} is not a vitest JSON report`,
    ),
  );
  const recorded = parseWith(
    metricsFileSchema,
    JSON.parse(readText(METRICS_FILE)),
    `${METRICS_FILE} is not valid`,
  );
  if (action === 'write') {
    const lint = parseWith(
      lintSchema,
      JSON.parse(readText(LINT_FILE)),
      `${LINT_FILE} is not an oxlint JSON report`,
    );
    const audit = parseWith(
      auditSchema,
      JSON.parse(readText(AUDIT_FILE)),
      `${AUDIT_FILE} is not an npm audit JSON report`,
    );
    const metrics = {
      ...recorded,
      ...measured,
      lintWarnings: lint.diagnostics.length,
      vulnerabilities: audit.metadata.vulnerabilities.total,
    };
    writeFileSync(METRICS_FILE, `${JSON.stringify(metrics, null, 2)}\n`);
  } else {
    const stale = staleCoverage(recorded, measured);
    for (const line of stale) {
      console.log(`::error::${line}`);
    }
    console.log(`::notice::${testReport(recorded, measured)}`);
    if (stale.length > 0) {
      process.exitCode = 1;
    }
  }
} catch (caught) {
  if (!(caught instanceof Error)) {
    throw caught;
  }
  console.error(caught.message);
  process.exitCode = 1;
}
