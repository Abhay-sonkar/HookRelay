import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/failure/**/*.test.ts'],
    globalSetup: 'tests/integration/setup.ts',
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
