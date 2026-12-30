import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['{apps/server,packages/*}/src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        // La UI necesita DOM y los matchers de jest-dom; el setup vive junto a las librerías (apps/web).
        test: {
          name: 'web',
          include: ['apps/web/src/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['apps/web/src/test/setup.ts'],
        },
      },
    ],
  },
});
