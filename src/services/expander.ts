import { buildFallbackContinuations } from '../engine/presets';
import type {
  ExpandRequest,
  ExpandResponse,
  ExpandSource,
  RawIntentSpec,
  RawPhraseSpec,
  ToneKey,
} from '../engine/types';

export interface ExpanderStatus {
  readonly source: ExpandSource;
  readonly model: string;
  readonly latencyMs: number | null;
  readonly emaLatencyMs: number;
  readonly hasServerKey: boolean;
  readonly inFlight: number;
  readonly lastError: string | null;
}

export interface ContinueExpansionResult {
  readonly phrases: readonly RawPhraseSpec[];
  readonly complete: boolean;
}

type StatusListener = (status: ExpanderStatus) => void;

const MAX_CACHE_ENTRIES = 120;
const STORAGE_KEY = 'dasher_api_key';
const LEGACY_STORAGE_KEY = 'dasher_gemini_key';

function isLiveSource(source: ExpandSource): boolean {
  return source === 'cerebras' || source === 'groq' || source === 'gemini';
}

export class ThoughtExpander {
  private readonly rootCache = new Map<string, readonly RawIntentSpec[]>();
  private readonly continueCache = new Map<string, ContinueExpansionResult>();
  private readonly pendingRequests = new Map<string, Promise<ExpandResponse>>();
  private readonly listeners = new Set<StatusListener>();
  private clientApiKey = '';
  private status: ExpanderStatus = {
    source: 'fallback',
    model: 'local-demo',
    latencyMs: null,
    emaLatencyMs: 320,
    hasServerKey: false,
    inFlight: 0,
    lastError: null,
  };

  constructor() {
    try {
      const saved =
        window.localStorage.getItem(STORAGE_KEY) ||
        window.localStorage.getItem(LEGACY_STORAGE_KEY);
      if (saved) this.clientApiKey = saved;
    } catch {
      // Ignore storage access errors in private browsing
    }
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<ExpanderStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) {
      fn(this.status);
    }
  }

  getClientApiKey(): string {
    return this.clientApiKey;
  }

  setClientApiKey(key: string): void {
    this.clientApiKey = key.trim();
    this.rootCache.clear();
    this.continueCache.clear();
    try {
      if (this.clientApiKey) {
        window.localStorage.setItem(STORAGE_KEY, this.clientApiKey);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  async probeServer(): Promise<void> {
    try {
      const res = await fetch('/api/expand', { method: 'GET' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        hasServerKey?: boolean;
        provider?: ExpandSource;
        model?: string;
      };
      const hasServerKey = Boolean(data.hasServerKey);
      const nextSource: ExpandSource = this.clientApiKey
        ? this.clientApiKey.startsWith('csk-')
          ? 'cerebras'
          : this.clientApiKey.startsWith('gsk_')
            ? 'groq'
            : 'gemini'
        : data.provider ?? (hasServerKey ? 'cerebras' : 'fallback');
      this.emit({
        hasServerKey,
        ...(hasServerKey || this.clientApiKey
          ? { source: nextSource, model: data.model ?? 'qwen-3.8-27b' }
          : {}),
      });
    } catch {
      // Ignore offline probe failures
    }
  }

  private async postExpand(req: ExpandRequest): Promise<ExpandResponse> {
    const key = `${req.mode}::${req.context}::${req.typed}::${req.intentTag ?? ''}::${req.partialWord ?? ''}`;
    const existing = this.pendingRequests.get(key);
    if (existing) return existing;

    this.emit({ inFlight: this.status.inFlight + 1 });

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.clientApiKey) {
      headers['x-api-key'] = this.clientApiKey;
    }

    const promise = fetch('/api/expand', {
      method: 'POST',
      headers,
      body: JSON.stringify(req),
    })
      .then(async (res) => {
        if (!res.ok) {
          let detail = `HTTP ${res.status}`;
          try {
            const payload = (await res.json()) as { error?: unknown };
            if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
              detail = payload.error.trim();
            }
          } catch {
            // Fall back to HTTP status string
          }
          throw new Error(detail);
        }
        return (await res.json()) as ExpandResponse;
      })
      .then((data) => {
        const isLive = isLiveSource(data.source);
        const clampedSample = Math.min(data.latencyMs, Math.round(this.status.emaLatencyMs * 1.75));
        const nextEma =
          isLive && req.mode === 'continue' && data.latencyMs > 30
            ? Math.round(this.status.emaLatencyMs * 0.78 + clampedSample * 0.22)
            : this.status.emaLatencyMs;
        this.emit({
          source: data.source,
          model: data.model,
          latencyMs: data.latencyMs,
          emaLatencyMs: nextEma,
          lastError: data.error ?? null,
        });
        return data;
      })
      .catch((err: unknown): ExpandResponse => {
        const msg = err instanceof Error ? err.message : 'Offline';
        this.emit({ source: 'fallback', lastError: msg });
        if (req.mode === 'root') {
          return {
            mode: 'root',
            intents: [],
            source: 'fallback',
            model: 'local-demo',
            latencyMs: 1,
            error: msg,
          };
        }
        return {
          mode: 'continue',
          phrases: buildFallbackContinuations(req.typed, 'neutral'),
          source: 'fallback',
          model: 'local-demo',
          latencyMs: 1,
          error: msg,
        };
      })
      .finally(() => {
        this.pendingRequests.delete(key);
        this.emit({ inFlight: Math.max(0, this.status.inFlight - 1) });
      });

    this.pendingRequests.set(key, promise);
    return promise;
  }

  getCachedRoot(context: string): readonly RawIntentSpec[] | undefined {
    return this.rootCache.get(context.trim().toLowerCase());
  }

  async expandRoot(context: string): Promise<readonly RawIntentSpec[] | null> {
    const cacheKey = context.trim().toLowerCase();
    const cached = this.rootCache.get(cacheKey);
    if (cached) return cached;

    const res = await this.postExpand({ mode: 'root', context, typed: '' });
    if (res.mode === 'root' && res.intents.length > 0) {
      if (isLiveSource(res.source)) {
        if (this.rootCache.size >= MAX_CACHE_ENTRIES) {
          const oldest = this.rootCache.keys().next().value;
          if (oldest !== undefined) this.rootCache.delete(oldest);
        }
        this.rootCache.set(cacheKey, res.intents);
      }
      return res.intents;
    }
    return null;
  }

  async expandContinue(
    context: string,
    typed: string,
    intentTag: string,
    fallbackTone: ToneKey,
    partialWord?: string,
  ): Promise<ContinueExpansionResult> {
    const cleanPartial = partialWord?.trim();
    const cacheKey = `${context.trim().toLowerCase()}||${typed.trim().toLowerCase()}||${(cleanPartial ?? '').toLowerCase()}`;
    const cached = this.continueCache.get(cacheKey);
    if (cached) return cached;

    const res = await this.postExpand({
      mode: 'continue',
      context,
      typed,
      intentTag,
      ...(cleanPartial ? { partialWord: cleanPartial } : {}),
    });

    if (res.mode === 'continue' && res.complete) {
      const doneResult: ContinueExpansionResult = { phrases: [], complete: true };
      if (isLiveSource(res.source)) {
        if (this.continueCache.size >= MAX_CACHE_ENTRIES) {
          const oldest = this.continueCache.keys().next().value;
          if (oldest !== undefined) this.continueCache.delete(oldest);
        }
        this.continueCache.set(cacheKey, doneResult);
      }
      return doneResult;
    }

    const hasLivePhrases = res.mode === 'continue' && res.phrases.length > 0;
    const phrases = hasLivePhrases
      ? res.phrases
      : buildFallbackContinuations(typed, fallbackTone);
    const result: ContinueExpansionResult = { phrases, complete: false };

    if (isLiveSource(res.source) && hasLivePhrases) {
      if (this.continueCache.size >= MAX_CACHE_ENTRIES) {
        const oldest = this.continueCache.keys().next().value;
        if (oldest !== undefined) this.continueCache.delete(oldest);
      }
      this.continueCache.set(cacheKey, result);
    }
    return result;
  }
}
