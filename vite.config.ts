import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    host: true,
    port: 5180,
    strictPort: false,
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
