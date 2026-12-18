/// <reference types="vitest/config" />
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The browser talks only to this origin; /api is proxied to the backend, so the
// backend's __Host- session cookie and same-origin CSRF rule work unchanged in
// development. In production the gateway serves both under one origin.
const backend = process.env.BACKEND_URL ?? 'http://127.0.0.1:4100';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: {
    port: 5173,
    strictPort: true,
    host: 'localhost',
    proxy: { '/api': { target: backend, changeOrigin: false, xfwd: true } },
  },
  preview: { port: 4173, proxy: { '/api': { target: backend, changeOrigin: false } } },
  build: {
    sourcemap: true,
    target: 'es2022',
    chunkSizeWarningLimit: 500,
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks: they change less often than app code, so browsers keep them cached.
        // Charts load only with the pages that draw them (dashboard, reports).
        codeSplitting: {
          groups: [
            { name: 'vendor-charts', test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|decimal\.js-light|reselect|@reduxjs|redux|react-redux)[\\/]/, priority: 30 },
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/, priority: 40 },
            { name: 'vendor-data', test: /node_modules[\\/](@tanstack|react-hook-form|@hookform|zod|openapi-fetch|decimal\.js|date-fns)[\\/]/, priority: 15 },
            { name: 'vendor-ui', test: /node_modules[\\/](@radix-ui|cmdk|sonner|lucide-react|@floating-ui)[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
  },
});
