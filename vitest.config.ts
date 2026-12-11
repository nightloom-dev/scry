import { defineConfig } from 'vitest/config';

// Проекты — пакеты монорепо и e2e/api (ADR-0003). Worktree воркеров (.claude/, .longhaul/tmp/) не входят.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'tools/*', 'e2e/api'],
    passWithNoTests: true,
  },
});
