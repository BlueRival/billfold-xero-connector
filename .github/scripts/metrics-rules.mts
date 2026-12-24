// The health numbers kept in .github/metrics.json: coverage, how many tests there are, how
// long they take, lint problems and known vulnerabilities.
// vitest.config.mts reads the coverage from the file as its limits, so coverage that falls
// fails npm test. These rules say what a test run measured, and which numbers of the file no
// longer match it. The size of the package joins them at 1.0.0.

import { z } from 'zod';

export const METRICS_FILE = '.github/metrics.json';

export const COVERAGE_KINDS = [
  'lines',
  'branches',
  'functions',
  'statements',
] as const;

type CoverageKind = (typeof COVERAGE_KINDS)[number];

export type Coverage = Readonly<Record<CoverageKind, number>>;

export interface Metrics {
  /** Percent of the source the tests cover, per kind. */
  readonly coverage: Coverage;
  /** How many tests there are. */
  readonly tests: number;
  /** Every test's own time added up, in seconds, on the machine that measured it. */
  readonly testSeconds: number;
}

/** What the file holds. */
export interface MetricsFile extends Metrics {
  /** Lint problems. Every warning fails the lint here, so this stays 0. */
  readonly lintWarnings: number;
  /** Known vulnerabilities in the dependencies, as npm audit counts them. */
  readonly vulnerabilities: number;
}

const MAX_TESTS = 1_000_000;
const MAX_SECONDS = 1_000_000;

const percent = z.number().min(0).max(100);

/** The schema of the file. */
export const metricsFileSchema = z.object({
  coverage: z.object({
    lines: percent,
    branches: percent,
    functions: percent,
    statements: percent,
  }),
  tests: z.number().int().min(0).max(MAX_TESTS),
  testSeconds: z.number().min(0).max(MAX_SECONDS),
  lintWarnings: z.number().int().min(0).max(MAX_TESTS),
  vulnerabilities: z.number().int().min(0).max(MAX_TESTS),
});

/** The part of vitest's coverage summary (coverage-summary.json) the rules read. */
export interface CoverageSummary {
  readonly total: Readonly<Record<CoverageKind, { readonly pct: number }>>;
}

/** The part of vitest's JSON report the rules read. */
export interface TestReport {
  readonly numTotalTests: number;
  readonly testResults: readonly {
    readonly assertionResults: readonly {
      readonly duration?: number | null | undefined;
    }[];
  }[];
}

const NAMES: Readonly<Record<CoverageKind, string>> = {
  lines: 'Line',
  branches: 'Branch',
  functions: 'Function',
  statements: 'Statement',
};

const RUN = `Run npm run metrics and commit ${METRICS_FILE}.`;

const MS_PER_SECOND = 1000;

/** The numbers one test run measured. */
export function measuredMetrics(
  summary: CoverageSummary,
  report: TestReport,
): Metrics {
  let milliseconds = 0;
  for (const file of report.testResults) {
    for (const test of file.assertionResults) {
      milliseconds += test.duration ?? 0;
    }
  }
  return {
    coverage: {
      lines: summary.total.lines.pct,
      branches: summary.total.branches.pct,
      functions: summary.total.functions.pct,
      statements: summary.total.statements.pct,
    },
    tests: report.numTotalTests,
    // To a tenth of a second: finer than that is noise.
    testSeconds: Math.round(milliseconds / (MS_PER_SECOND / 10)) / 10,
  };
}

/**
 * One line for each kind of coverage the run measured differently from the file, saying how
 * to bring the file up to date. Coverage that rose moves its bar up; coverage that fell has
 * already failed npm test. The test count and the test time are recorded, never judged here:
 * fewer, better tests are fine, and the test time depends on the machine.
 */
export function staleCoverage(
  recorded: Metrics,
  measured: Metrics,
): readonly string[] {
  const lines: string[] = [];
  for (const kind of COVERAGE_KINDS) {
    const before = recorded.coverage[kind];
    const after = measured.coverage[kind];
    if (before !== after) {
      lines.push(
        `${NAMES[kind]} coverage changed from ${String(before)} to ${String(after)} percent. ${RUN}`,
      );
    }
  }
  return lines;
}

/** The test count and the test time of a run, against the ones the file records. */
export function testReport(recorded: Metrics, measured: Metrics): string {
  return `${String(measured.tests)} tests took ${String(measured.testSeconds)} seconds here; ${METRICS_FILE} records ${String(recorded.tests)} tests in ${String(recorded.testSeconds)} seconds.`;
}
