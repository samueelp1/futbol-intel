import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// El frontend nunca ve claves: todas las llamadas externas pasan por /api (servidor Express en :8787).
// `vite build --mode static` genera la copia de solo lectura (rutas relativas, sin servidor).
// Web pública (página automática de GitHub, VITE_AUTO=1): entrada propia, sin la app completa ni sus estilos
const publicSite = process.env.VITE_AUTO === '1';
const entry = fileURLToPath(new URL(publicSite ? './src/public/main.tsx' : './src/appMain.tsx', import.meta.url));

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  resolve: { alias: { '@entry': entry } },
  base: mode === 'static' ? './' : '/',
  // Copia publicada: JS en ASCII puro (acentos escapados) para que no dependa de la codificación con que se sirva
  esbuild: mode === 'static' ? { charset: 'ascii' } : undefined,
  // VITE_AUTO=1: la página que publica GitHub Actions (se actualiza sola)
  define: mode === 'static' ? { 'import.meta.env.VITE_STATIC': JSON.stringify('1'), 'import.meta.env.VITE_AUTO': JSON.stringify(process.env.VITE_AUTO === '1' ? '1' : '') } : {},
  build: mode === 'static' ? { outDir: 'dist-static', emptyOutDir: true, assetsInlineLimit: 100000000, cssCodeSplit: false, modulePreload: false } : {},
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } },
}));
