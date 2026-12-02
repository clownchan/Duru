import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: 'src/ui',
  base: './',
  publicDir: false,
  build: { outDir: '../../dist', emptyOutDir: true },
} as any);
