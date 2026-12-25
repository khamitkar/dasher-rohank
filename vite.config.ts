import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';
import expandHandler from './api/expand.ts';

function localExpandApiPlugin(): Plugin {
  return {
    name: 'local-expand-api',
    configureServer(server) {
      server.middlewares.use('/api/expand', (req, res, next) => {
        if (req.method === 'GET' || req.method === 'POST' || req.method === 'OPTIONS') {
          void expandHandler(req, res);
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localExpandApiPlugin()],
});
