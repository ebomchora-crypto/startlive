import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  clean: true,
  sourcemap: true,
  // O pacote compartilhado é TypeScript puro: embute no bundle.
  noExternal: ['@startlive/shared'],
});
