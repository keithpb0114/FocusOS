import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'tests/domain/**/*.test.ts',
            'tests/adapters/**/*.test.ts',
            'tests/workflows/**/*.test.ts',
            'tests/orchestrator/**/*.test.ts',
          ],
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: [
            'tests/ui/**/*.test.{ts,tsx}',
            'tests/e2e/**/*.test.{ts,tsx}',
          ],
          setupFiles: ['tests/setup-ui.ts'],
        },
      },
    ],
  },
});
