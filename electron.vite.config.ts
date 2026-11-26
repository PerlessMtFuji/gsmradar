import { defineConfig } from 'electron-vite';
import { resolve } from 'node:path';

export default defineConfig({
  main: { build: { rollupOptions: { input: resolve(__dirname, 'src/main/main.ts'), external: ['jsdom'] } } },
  preload: { build: { rollupOptions: { input: resolve(__dirname, 'src/preload/preload.ts'), output: { format: 'cjs', entryFileNames: 'preload.js' } } } },
  renderer: { root: 'src/renderer', build: { rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } } },
});
