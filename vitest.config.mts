import { defineConfig } from 'vitest/config';

// Windows: a terminal opened as "e:\..." (lower-case drive) makes Vitest load two copies of itself in the default
// pools, and every suite fails with "Cannot read properties of undefined (reading 'config')".
// The vmThreads pool is not affected, so use it. Works the same from "E:\..." too.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], pool: 'vmThreads' },
});
