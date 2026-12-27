import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,mts}'],
    // Live tests call the vendor's sandbox. They run only in `npm run test:live`.
    exclude: [...configDefaults.exclude, 'test/live/**'],
    environment: 'node',
    // How long a test takes depends on how busy the machine is. The clock only ends a test that
    // hangs; it never judges speed.
    testTimeout: 60_000,
    // The JSON report gives .github/scripts/metrics.mts the test time.
    reporters: ['default', 'json'],
    outputFile: { json: 'coverage/tests.json' },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**'],
      // A floor: above it, coverage may fall.
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
