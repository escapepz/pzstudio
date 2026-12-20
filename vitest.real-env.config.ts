import { defineConfig } from 'vitest/config';
import baseConfig from './vitest.config';

/**
 * Config for the real-environment suite (tests/real-env): every test spawns
 * the built CLI binary as a child process, so the main `pnpm test` run
 * excludes this directory and it runs through `pnpm test:real-env` after the
 * CLI build. In CI only the linux gate job runs it, as one step after the
 * build; the windows/macos cross-platform jobs do not. No fake-home mocks
 * here — isolation happens through real HOME/USERPROFILE env overrides in
 * the spawned process.
 */
export default defineConfig({
    ...baseConfig,
    test: {
        ...baseConfig.test,
        include: ['tests/real-env/**/*.test.ts'],
        setupFiles: [],
        testTimeout: 60000,
    },
});
