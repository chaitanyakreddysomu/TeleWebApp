import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:8888',
    },
    // Dev-only: allow access through tunnel hostnames (ngrok/trycloudflare) that change each run.
    allowedHosts: true,
  },
});
