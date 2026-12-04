import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Windows: a terminal opened as "e:\..." (lower-case drive) makes Vitest load two copies of itself in the default
// pools, and every suite fails with "Cannot read properties of undefined (reading 'config')".
// The vmThreads pool is not affected, so use it. Works the same from "E:\..." too.
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: path.resolve(import.meta.dirname, 'src').replace(/\\/g, '/') + '/' },
      { find: /^next\/(server|headers)$/, replacement: 'next/$1.js' },
    ],
  },
  test: {
    include: ['tests/**/*.test.ts'], pool: 'vmThreads',
    globalSetup: ['tests/setup/mongo.ts'], // temporary MongoDB, never the one in .env.local
    testTimeout: 20_000, hookTimeout: 60_000,
  },
});
