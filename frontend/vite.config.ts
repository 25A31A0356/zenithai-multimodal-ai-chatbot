/// <reference types="vitest/config" />
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The shared .env lives in the project root; only VITE_* variables reach the browser.
export default defineConfig({
  envDir: '..',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  server: {
    port: 5273,
    strictPort: true,
    proxy: {
      // Same-origin in development: cookies + SSE streaming work without CORS.
      '/api': { target: 'http://localhost:4500', changeOrigin: false },
    },
  },
  preview: { port: 5273 },
  build: { chunkSizeWarningLimit: 1000 },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
