import { defineConfig } from 'vitest/config';

// Projects: the monorepo packages and e2e/api (ADR-0003). Git worktrees under .claude/ and .longhaul/tmp/ are not included.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'tools/*', 'e2e/api'],
    passWithNoTests: true,
  },
});
