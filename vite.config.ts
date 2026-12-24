import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';
import { handleExpandRequest } from './api/expand.ts';

function localExpandApiPlugin(): Plugin {
  return {
    name: 'local-expand-api',
    configureServer(server) {
      server.middlewares.use('/api/expand', (req, res, next) => {
        if (req.method === 'GET') {
          const hasServerKey = Boolean(process.env.GEMINI_API_KEY?.trim());
          const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true, hasServerKey, model }));
          return;
        }
        if (req.method !== 'POST') {
          next();
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = {};
          }
          const headerKey = req.headers['x-gemini-key'];
          const clientKey = typeof headerKey === 'string' ? headerKey : undefined;
          const apiKey = clientKey?.trim() || process.env.GEMINI_API_KEY?.trim();

          void handleExpandRequest(parsed, apiKey).then((result) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(result));
          });
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localExpandApiPlugin()],
});
