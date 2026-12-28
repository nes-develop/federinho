import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    host: true,
    port: 5180,
    strictPort: false,
    proxy: {
      '/api': 'http://localhost:5190',
      '/admin': 'http://localhost:5190',
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
