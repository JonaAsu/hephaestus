import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API_TARGET = 'http://127.0.0.1:8040';

export default defineConfig({
  // Rutas relativas: la misma compilación sirve en la raíz o publicada bajo un prefijo.
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      // changeOrigin reescribe Host a 127.0.0.1:8040 (lo exige la guarda anti DNS-rebinding del servidor);
      // el Origin (http://localhost:5173) viaja intacto y debe figurar en ALLOWED_ORIGINS.
      '/api': { target: API_TARGET, changeOrigin: true },
      '/auth': { target: API_TARGET, changeOrigin: true },
      '/ws': { target: API_TARGET, changeOrigin: true, ws: true },
    },
  },
});
