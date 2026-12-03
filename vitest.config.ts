import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['tests/vitest.setup.ts'],
    include: ['tests/**/*.test.{js,ts,tsx}'],
    exclude: [
      'tests/electron/cache.test.js',
      'tests/electron/cache.migration.test.js',
      'tests/electron/profile-bootstrap.test.js',
      'tests/electron/storage-compatibility.test.js',
      'tests/electron/store-*.test.js',
    ],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'artifacts/coverage',
      reporter: ['text', 'html', 'json-summary'],
      include: ['src/**/*.{ts,tsx}', 'electron/**/*.js'],
      exclude: [
        '**/*.test.*',
        'src/**/*.d.ts',
        'src/assets/**',
        'src/**/*.css',
        'build/**',
        'artifacts/**',
        'node_modules/**',
        'scripts/**',
        'testspace/**',
      ],
    },
  },
});
