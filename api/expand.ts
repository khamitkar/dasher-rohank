import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ExpandRequest,
  ExpandResponse,
  RawIntentSpec,
  RawPhraseSpec,
  ToneKey,
} from '../src/engine/types.ts';

const MODEL_CHAIN = [
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
] as const;
const VALID_TONES: ReadonlySet<ToneKey> = new Set([
  'agree',
  'pivot',
  'ask',
  'decline',
  'playful',
  'neutral',
]);

function normalizeTone(value: string | undefined, fallback: ToneKey = 'neutral'): ToneKey {
  const clean = (value ?? '').trim().toLowerCase();
  if (VALID_TONES.has(clean as ToneKey)) {
    return clean as ToneKey;
  }
  return fallback;
}

function parseWeight(raw: string | undefined, fallback: number): number {
  const n = Number.parseFloat((raw ?? '').trim());
  if (Number.isFinite(n) && n > 0) {
    return Math.min(1, Math.max(0.04, n));
  }
  return fallback;
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Parses ultra-compact plain-text lines (avoids Gemini 3.x JSON-mode latency spikes
 * and cuts output tokens by ~65%):
 *   I|tag|tone|weight
 *   P|weight|opening phrase
 *   N|weight|follow-up phrase
 */
export function parseCompactRoot(raw: string): RawIntentSpec[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•]\s*/, ''))
    .filter((l) => l.length > 0 && !l.startsWith('```'));

  interface MutablePhrase {
    text: string;
    weight: number;
    tone: ToneKey;
    endOfSentence?: boolean;
    next: RawPhraseSpec[];
  }
  interface MutableIntent {
    tag: string;
    tone: ToneKey;
    weight: number;
    phrases: MutablePhrase[];
  }

  const intents: MutableIntent[] = [];
  const fallbackTones: readonly ToneKey[] = ['agree', 'pivot', 'ask', 'decline', 'playful'];
  let currIntent: MutableIntent | null = null;
  let currPhrase: MutablePhrase | null = null;

  for (const line of lines) {
    const parts = line.split('|').map((p) => p.trim());
    const kind = (parts[0] ?? '').toUpperCase();

    if (kind === 'I' && parts.length >= 3 && intents.length < 5) {
      const tag = cleanText(parts[1], 18);
      if (!tag) continue;
      const tone = normalizeTone(parts[2], fallbackTones[intents.length % fallbackTones.length] ?? 'neutral');
      const weight = parseWeight(parts[3], Math.max(0.08, 0.34 - intents.length * 0.05));
      currIntent = { tag, tone, weight, phrases: [] };
      currPhrase = null;
      intents.push(currIntent);
    } else if (kind === 'P' && currIntent && parts.length >= 3 && currIntent.phrases.length < 3) {
      const text = cleanText(parts.slice(2).join(' '), 64);
      if (text.length < 2) continue;
      const weight = parseWeight(parts[1], Math.max(0.15, 0.44 - currIntent.phrases.length * 0.1));
      currPhrase = {
        text,
        weight,
        tone: currIntent.tone,
        ...(/[.!?]$/.test(text) ? { endOfSentence: true } : {}),
        next: [],
      };
      currIntent.phrases.push(currPhrase);
    } else if (kind === 'N' && currPhrase && parts.length >= 3 && currPhrase.next.length < 3) {
      const text = cleanText(parts.slice(2).join(' '), 72);
      if (text.length < 2) continue;
      const weight = parseWeight(parts[1], Math.max(0.15, 0.45 - currPhrase.next.length * 0.1));
      currPhrase.next.push({
        text,
        weight,
        tone: currPhrase.tone,
        ...(/[.!?]$/.test(text) ? { endOfSentence: true } : {}),
      });
    }
  }

  return intents
    .filter((intent) => intent.phrases.length > 0)
    .map((intent) => ({
      tag: intent.tag,
      tone: intent.tone,
      weight: intent.weight,
      phrases: intent.phrases.map((p) => ({
        text: p.text,
        weight: p.weight,
        tone: p.tone,
        ...(p.endOfSentence ? { endOfSentence: true } : {}),
        ...(p.next.length > 0 ? { next: p.next } : {}),
      })),
    }));
}

/**
 * Parses compact continuation lines:
 *   tone|weight|next phrase chunk
 */
export function parseCompactContinue(raw: string): RawPhraseSpec[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•\d.)]+\s*/, ''))
    .filter((l) => l.length > 0 && !l.startsWith('```'));

  const out: RawPhraseSpec[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length && out.length < 5; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split('|').map((p) => p.trim());
    if (parts.length < 3) continue;

    const tone = normalizeTone(parts[0], 'neutral');
    const weight = parseWeight(parts[1], Math.max(0.08, 0.34 - out.length * 0.05));
    const text = cleanText(parts.slice(2).join(' '), 72);
    if (text.length < 2) continue;
    const dedup = text.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    out.push({
      text,
      weight,
      tone,
      ...(/[.!?]$/.test(text) ? { endOfSentence: true } : {}),
    });
  }

  return out;
}

function buildPrompt(req: ExpandRequest): string {
  const ctx = req.context.trim();
  const typed = req.typed.trim();

  if (req.mode === 'root') {
    const scenario =
      ctx.length > 0
        ? `Replying to: "${ctx}"`
        : 'Starting a fresh message or thought with no prompt.';

    return [
      'You power Thought-Space Dasher, a continuous zooming text-entry tool.',
      'Write like a sharp, real human texting: natural contractions, punchy phrasing, specific details, zero chatbot clichés.',
      scenario,
      'Output ONLY plain pipe-separated lines (no markdown, no explanation, no blank lines):',
      'I|<1-2 word intent>|<agree|pivot|ask|decline|playful>|<weight 0.08-0.40>',
      'P|<weight 0.20-0.50>|<short opening chunk 2-6 words>',
      'N|<weight 0.20-0.55>|<natural follow-up chunk 2-7 words>',
      'Rules: Exactly 5 contrasting intents (most likely first). Each intent has 3 P lines, and each P line has 2 N lines immediately beneath it. End P lines with natural punctuation (like — or , or ? or .) so P + N reads as one seamless sentence.',
    ].join('\n');
  }

  const intentHint = req.intentTag ? `Direction: ${req.intentTag}.` : '';
  return [
    'You power Thought-Space Dasher, a continuous zooming text-entry tool.',
    'Write like a sharp, real human: natural contractions, crisp phrasing, zero AI clichés.',
    ctx.length > 0 ? `Replying to: "${ctx}"` : 'Free-form writing.',
    `Already written: "${typed}"`,
    intentHint,
    'Predict 5 distinct, natural NEXT chunks (2-7 words) continuing directly after the written text without repeating it.',
    'Output EXACTLY 5 plain lines (no markdown, no intro):',
    '<agree|pivot|ask|decline|playful>|<weight 0.08-0.40>|<next chunk>',
  ].join('\n');
}

function localFallbackPhrases(typed: string): RawPhraseSpec[] {
  const endsSentence = /[.!?]$/.test(typed.trim());
  if (endsSentence) {
    return [
      { text: 'Let me know what works!', weight: 0.3, tone: 'agree', endOfSentence: true },
      { text: 'Also, one quick thing —', weight: 0.24, tone: 'pivot' },
      { text: 'What do you think?', weight: 0.2, tone: 'ask', endOfSentence: true },
      { text: 'Catch you soon.', weight: 0.15, tone: 'neutral', endOfSentence: true },
      { text: 'Haha seriously though.', weight: 0.11, tone: 'playful', endOfSentence: true },
    ];
  }
  return [
    { text: 'and we can figure it out from there.', weight: 0.3, tone: 'agree', endOfSentence: true },
    { text: '— does that sound good?', weight: 0.24, tone: 'ask', endOfSentence: true },
    { text: 'but let me double-check first.', weight: 0.2, tone: 'pivot', endOfSentence: true },
    { text: 'if you are up for it.', weight: 0.15, tone: 'neutral', endOfSentence: true },
    { text: 'honestly way easier that way.', weight: 0.11, tone: 'playful', endOfSentence: true },
  ];
}

function fallbackResponse(
  req: ExpandRequest,
  startedAt: number,
  error?: string,
): ExpandResponse {
  const latencyMs = Math.max(1, Date.now() - startedAt);
  if (req.mode === 'root') {
    return {
      mode: 'root',
      intents: [],
      source: 'fallback',
      model: 'local-demo',
      latencyMs,
      ...(error ? { error } : {}),
    };
  }

  return {
    mode: 'continue',
    phrases: localFallbackPhrases(req.typed),
    source: 'fallback',
    model: 'local-demo',
    latencyMs,
    ...(error ? { error } : {}),
  };
}

async function callGeminiModel(
  model: string,
  apiKey: string,
  prompt: string,
  maxOutputTokens: number,
  timeoutMs: number,
): Promise<{ ok: true; text: string } | { ok: false; error: string; retryable: boolean }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens,
          thinkingConfig: { thinkingLevel: 'minimal' },
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Gemini ${model} HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`,
        retryable: res.status === 429 || res.status >= 500 || res.status === 404,
      };
    }

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      return { ok: false, error: `Empty response from ${model}`, retryable: true };
    }
    return { ok: true, text: rawText };
  } catch (err) {
    clearTimeout(timeout);
    const msg = err instanceof Error ? err.message : 'Network error';
    return { ok: false, error: `${model}: ${msg}`, retryable: true };
  }
}

export async function handleExpandRequest(
  rawBody: unknown,
  apiKey: string | undefined,
  modelOverride?: string,
): Promise<ExpandResponse> {
  const startedAt = Date.now();
  const body =
    rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};

  const req: ExpandRequest = {
    mode: body.mode === 'root' ? 'root' : 'continue',
    context: cleanText(body.context, 600),
    typed: cleanText(body.typed, 800),
    ...(typeof body.intentTag === 'string'
      ? { intentTag: cleanText(body.intentTag, 32) }
      : {}),
  };

  const trimmedKey = apiKey?.trim();
  if (!trimmedKey) {
    return fallbackResponse(req, startedAt);
  }

  const envModel = process.env.GEMINI_MODEL?.trim();
  const models: string[] = modelOverride?.trim()
    ? [modelOverride.trim()]
    : envModel
      ? [envModel, ...MODEL_CHAIN.filter((m) => m !== envModel)]
      : [...MODEL_CHAIN];

  const prompt = buildPrompt(req);
  const maxOutputTokens = req.mode === 'root' ? 680 : 180;
  const timeoutMs = req.mode === 'root' ? 6500 : 2400;
  let lastError = 'Gemini unavailable';

  for (const model of models) {
    const attempt = await callGeminiModel(model, trimmedKey, prompt, maxOutputTokens, timeoutMs);
    if (!attempt.ok) {
      lastError = attempt.error;
      if (!attempt.retryable) break;
      continue;
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (req.mode === 'root') {
      const intents = parseCompactRoot(attempt.text);
      if (intents.length > 0) {
        return { mode: 'root', intents, source: 'gemini', model, latencyMs };
      }
      lastError = `Unparseable root output from ${model}`;
      continue;
    }

    const phrases = parseCompactContinue(attempt.text);
    if (phrases.length > 0) {
      return { mode: 'continue', phrases, source: 'gemini', model, latencyMs };
    }
    lastError = `Unparseable continuation output from ${model}`;
  }

  return fallbackResponse(req, startedAt, lastError);
}

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

async function readJsonBody(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return {};
      }
    }
    return req.body;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export default async function handler(
  req: VercelRequest,
  res: ServerResponse,
): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === 'GET') {
    const hasServerKey = Boolean(process.env.GEMINI_API_KEY?.trim());
    const model = process.env.GEMINI_MODEL?.trim() || MODEL_CHAIN[0];
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, hasServerKey, model }));
    return;
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const headerKey = req.headers['x-gemini-key'];
  const clientKey = typeof headerKey === 'string' ? headerKey : undefined;
  const apiKey = process.env.GEMINI_API_KEY?.trim() || clientKey;

  const body = await readJsonBody(req);
  const result = await handleExpandRequest(body, apiKey);

  res.statusCode = 200;
  res.end(JSON.stringify(result));
}
