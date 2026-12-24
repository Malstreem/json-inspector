import { defineConfig } from 'vitest/config';

// Without a config here, Vitest walks up and loads the frontend's vite.config.ts,
// whose dependencies are not installed when only the server is.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
