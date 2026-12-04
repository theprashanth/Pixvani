import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const shared = resolve(import.meta.dirname, 'shared')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    build: {
      outDir: 'out/main',
      rollupOptions: { input: { index: resolve(import.meta.dirname, 'apps/desktop/electron/main.ts'), groupingWorker: resolve(import.meta.dirname, 'apps/desktop/electron/analysis/groupingWorker.ts') }, external: ['node:sqlite'] }
    }
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      outDir: 'out/preload',
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'apps/desktop/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: resolve(import.meta.dirname, 'apps/desktop/renderer'),
    resolve: { alias: { '@shared': shared, '@': resolve(import.meta.dirname, 'apps/desktop/renderer/src') } },
    plugins: [react(), tailwindcss()],
    build: { outDir: resolve(import.meta.dirname, 'out/renderer'), rollupOptions: { input: resolve(import.meta.dirname, 'apps/desktop/renderer/index.html') } }
  }
})
