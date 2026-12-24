import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  measuredMetrics,
  staleCoverage,
  testReport,
  type Metrics,
} from '../../.github/scripts/metrics-rules.mts';

const RECORDED: Metrics = {
  coverage: { lines: 100, branches: 99.03, functions: 100, statements: 100 },
  tests: 273,
  testSeconds: 9.6,
};

const RUN = 'Run npm run metrics and commit .github/metrics.json.';

const pct = (value: number): { readonly pct: number } => ({ pct: value });

describe('measuredMetrics', () => {
  it('takes the total coverage, the test count and the test time added up', () => {
    const summary = {
      total: {
        lines: pct(100),
        branches: pct(99.03),
        functions: pct(100),
        statements: pct(100),
      },
    };
    const results = {
      numTotalTests: 3,
      testResults: [
        { assertionResults: [{ duration: 4000.04 }, { duration: 5571.84 }] },
        { assertionResults: [{ duration: null }, {}] },
      ],
    };

    assert.deepEqual(measuredMetrics(summary, results), {
      ...RECORDED,
      tests: 3,
    });
  });

  it('counts a run with no test time as 0 seconds', () => {
    const summary = {
      total: {
        lines: pct(0),
        branches: pct(0),
        functions: pct(0),
        statements: pct(0),
      },
    };

    assert.equal(
      measuredMetrics(summary, { numTotalTests: 0, testResults: [] })
        .testSeconds,
      0,
    );
  });
});

describe('staleCoverage', () => {
  it('finds nothing when the file holds the measured coverage', () => {
    assert.deepEqual(
      staleCoverage(RECORDED, { ...RECORDED, tests: 280, testSeconds: 20 }),
      [],
    );
  });

  it('names each kind of coverage that changed, so its bar moves', () => {
    const changed = {
      ...RECORDED,
      coverage: { ...RECORDED.coverage, lines: 99.5, branches: 100 },
    };

    assert.deepEqual(staleCoverage(RECORDED, changed), [
      `Line coverage changed from 100 to 99.5 percent. ${RUN}`,
      `Branch coverage changed from 99.03 to 100 percent. ${RUN}`,
    ]);
  });
});

describe('testReport', () => {
  it('gives the measured test count and time against the recorded ones', () => {
    assert.equal(
      testReport(RECORDED, { ...RECORDED, tests: 280, testSeconds: 11.3 }),
      '280 tests took 11.3 seconds here; .github/metrics.json records 273 tests in 9.6 seconds.',
    );
  });
});
