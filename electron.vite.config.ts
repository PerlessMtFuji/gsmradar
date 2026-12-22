import { defineConfig } from 'electron-vite';
import { resolve } from 'node:path';

export default defineConfig({
  main: { build: { rollupOptions: { input: resolve(__dirname, 'src/main/main.ts'), external: ['jsdom', 'electron-updater'] } } },
  preload: {
    build: {
      // Sandboxed preloads cannot load shared chunks: each one must be a single file.
      isolatedEntries: true,
      rollupOptions: {
        input: {
          preload: resolve(__dirname, 'src/preload/preload.ts'),
          teachPreload: resolve(__dirname, 'src/preload/teachPreload.ts'),
        },
        output: { format: 'cjs', entryFileNames: '[name].js' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          teach: resolve(__dirname, 'src/renderer/teach.html'),
        },
      },
    },
  },
});
