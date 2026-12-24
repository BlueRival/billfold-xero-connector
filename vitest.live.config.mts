import { defineConfig } from 'vitest/config';

// Live tests call the vendor's sandbox over the network, so they are slow and need credentials.
// They are never part of `npm test` or CI. README.md names their variables.
export default defineConfig({
  test: {
    include: ['test/live/**/*.test.ts'],
    environment: 'node',
    // One run of the client suite makes hundreds of calls to the sandbox.
    testTimeout: 900_000,
    // The tests share one sandbox company, so they run one file at a time.
    fileParallelism: false,
  },
});
