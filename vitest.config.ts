import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Root Vitest configuration for the arc-route monorepo.
 *
 * Workspace projects pick up their own vitest.config via `vitest.workspace.ts`,
 * but this root config provides shared resolution (so `@arc-route/*` path
 * aliases resolve during tests) and sensible defaults for running the whole
 * suite from the repo root with `pnpm test` at the root level.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@arc-route/client': path.resolve(__dirname, 'packages/client/src'),
      '@arc-route/execution': path.resolve(__dirname, 'packages/execution/src'),
      '@arc-route/graph': path.resolve(__dirname, 'packages/graph/src'),
      '@arc-route/routing-engine': path.resolve(__dirname, 'packages/routing-engine/src'),
      '@arc-route/scoring': path.resolve(__dirname, 'packages/scoring/src'),
      '@arc-route/sdk': path.resolve(__dirname, 'packages/sdk/src'),
      '@arc-route/shared': path.resolve(__dirname, 'packages/shared/src'),
      '@arc-route/types': path.resolve(__dirname, 'packages/types/src'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['packages/**/src/**/*.{test,spec}.{ts,tsx}', 'packages/**/{test,tests}/**/*.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.turbo/**', '**/.next/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      reportsDirectory: './coverage',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.spec.ts', '**/index.ts', '**/*.d.ts', '**/types/**'],
    },
  },
});
