import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Tauri expects a fixed dev port; assets/ at the repo root is served as public files
// so `models/x.vrm` resolves to assets/models/x.vrm. Two pages: the avatar window
// (index.html) and the settings window (settings.html).
export default defineConfig({
  publicDir: '../../assets',
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    // three.js + three-vrm alone are ~750 kB minified.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        settings: resolve(import.meta.dirname, 'settings.html'),
        planner: resolve(import.meta.dirname, 'planner.html'),
        setup: resolve(import.meta.dirname, 'setup.html'),
        chat: resolve(import.meta.dirname, 'chat.html'),
      },
    },
  },
});
