import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';
import { handleExpandRequest, resolveClientCredentials } from './api/expand.ts';

function localExpandApiPlugin(): Plugin {
  return {
    name: 'local-expand-api',
    configureServer(server) {
      server.middlewares.use('/api/expand', (req, res, next) => {
        if (req.method === 'GET') {
          const serverGroq = process.env.GROQ_API_KEY?.trim();
          const serverGemini = process.env.GEMINI_API_KEY?.trim();
          const hasServerKey = Boolean(serverGroq || serverGemini);
          const provider = serverGroq ? 'groq' : serverGemini ? 'gemini' : 'fallback';
          const model = serverGroq
            ? process.env.GROQ_MODEL?.trim() || 'qwen/qwen3.8-27b'
            : process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true, hasServerKey, provider, model }));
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
          const rawKeyHeader = req.headers['x-api-key'] ?? req.headers['x-gemini-key'];
          const clientKey = typeof rawKeyHeader === 'string' ? rawKeyHeader : undefined;
          const creds = resolveClientCredentials(
            clientKey,
            process.env.GROQ_API_KEY?.trim(),
            process.env.GEMINI_API_KEY?.trim(),
          );

          void handleExpandRequest(parsed, creds).then((result) => {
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
