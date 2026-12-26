import { defineConfig } from 'vitest/config';
import baseConfig from './vitest.config';

/**
 * Only the Linux CI gate runs this suite, as `pnpm test:real-env`
 * (`.github/workflows/ci.yml`); `pnpm test` never does.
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
