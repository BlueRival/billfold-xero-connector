import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  measuredMetrics,
  testReport,
  type Metrics,
} from '../../.github/scripts/metrics-rules.mts';

const RECORDED: Metrics = {
  coverage: { lines: 100, branches: 99.03, functions: 100, statements: 100 },
  testSeconds: 9.6,
};

const pct = (value: number): { readonly pct: number } => ({ pct: value });

describe('measuredMetrics', () => {
  it('takes the total coverage, and the test time added up', () => {
    const summary = {
      total: {
        lines: pct(100),
        branches: pct(99.03),
        functions: pct(100),
        statements: pct(100),
      },
    };
    const results = {
      testResults: [
        { assertionResults: [{ duration: 4000.04 }, { duration: 5571.84 }] },
        { assertionResults: [{ duration: null }, {}] },
      ],
    };

    assert.deepEqual(measuredMetrics(summary, results), RECORDED);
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

    assert.equal(measuredMetrics(summary, { testResults: [] }).testSeconds, 0);
  });
});

describe('testReport', () => {
  it('gives what was measured against what the file records', () => {
    assert.equal(
      testReport(RECORDED, { ...RECORDED, testSeconds: 11.3 }),
      'Measured: lines 100, branches 99.03, functions 100, statements 100 percent, in 11.3 seconds. .github/metrics.json records: lines 100, branches 99.03, functions 100, statements 100 percent, in 9.6 seconds.',
    );
  });
});
