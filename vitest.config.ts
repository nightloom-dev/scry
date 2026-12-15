import { defineConfig } from 'vitest/config';

// Projects: the monorepo packages and e2e/api (ADR-0003).
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'tools/*', 'e2e/api'],
    passWithNoTests: true,
  },
});
