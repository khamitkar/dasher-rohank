import { describe, expect, it } from 'vitest';
import {
  buildPrompt,
  filterRedundantPhrases,
  handleExpandRequest,
  isCompleteSignal,
  parseCompactContinue,
  parseCompactRoot,
  resolveClientCredentials,
} from './expand.ts';

describe('api/expand handler', () => {
  it('returns clean fallback root payload when no API key is configured', async () => {
    const res = await handleExpandRequest(
      { mode: 'root', context: 'Hey, free for dinner around 7pm near Indiranagar?', typed: '' },
      undefined,
    );

    expect(res.mode).toBe('root');
    expect(res.source).toBe('fallback');
    if (res.mode === 'root') {
      expect(Array.isArray(res.intents)).toBe(true);
    }
  });

  it('returns diverse continuation phrases cleanly for arbitrary partial text', async () => {
    const res = await handleExpandRequest(
      { mode: 'continue', context: '', typed: 'Sounds great, see you' },
      '',
    );

    expect(res.mode).toBe('continue');
    expect(res.source).toBe('fallback');
    if (res.mode === 'continue') {
      expect(res.phrases.length).toBe(5);
    }
  });

  it('handles garbage input safely without throwing', async () => {
    const res = await handleExpandRequest('not-an-object', undefined);
    expect(res.mode).toBe('continue');
    expect(res.source).toBe('fallback');
  });

  it('parses compact plain-text root tree accurately', () => {
    const sample = [
      'I|Yes, in|agree|0.34',
      'P|0.45|Yeah let us go!',
      'N|0.50|Meet downstairs in 5?',
      'N|0.50|Where are we heading?',
      'I|Too busy|decline|0.20',
      'P|0.60|Rain check today —',
      'N|1.0|swamped before standup.',
    ].join('\n');

    const intents = parseCompactRoot(sample);
    expect(intents).toHaveLength(2);
    expect(intents[0]?.tag).toBe('Yes, in');
    expect(intents[0]?.phrases[0]?.next).toHaveLength(2);
    expect(intents[1]?.tone).toBe('decline');
  });

  it('parses compact plain-text continuations accurately', () => {
    const sample = [
      'agree|0.35|meet you downstairs in 5?',
      'ask|0.25|Third Wave or the corner spot?',
      'pivot|0.20|can we make it after standup?',
    ].join('\n');

    const phrases = parseCompactContinue(sample);
    expect(phrases).toHaveLength(3);
    expect(phrases[0]?.text).toBe('meet you downstairs in 5?');
    expect(phrases[1]?.tone).toBe('ask');
  });

  it('parses lean 2-level root output (I + P only, zero N lines)', () => {
    const sample = [
      'I|Hard pass|decline|0.40',
      'P|0.45|Absolutely not, clowns are creepy.',
      'P|0.35|Hard pass on that.',
      'P|0.20|No way, nightmare fuel.',
      'I|Hell yes|agree|0.22',
      'P|0.55|Wait, actually I am down!',
      'P|0.45|Chaos night, let us go.',
    ].join('\n');

    const intents = parseCompactRoot(sample);
    expect(intents).toHaveLength(2);
    expect(intents[0]?.tag).toBe('Hard pass');
    expect(intents[0]?.phrases).toHaveLength(3);
    expect(intents[0]?.phrases[0]?.next).toBeUndefined();
    expect(intents[1]?.tag).toBe('Hell yes');
    expect(intents[1]?.phrases).toHaveLength(2);
    expect(intents[1]?.phrases[0]?.next).toBeUndefined();
  });

  it('strips accidental angle brackets around compact continuation lines', () => {
    const sample = [
      '<agree|0.32|Sure, 7 works.>',
      '<ask|0.24|Do you prefer sushi?>',
    ].join('\n');

    const phrases = parseCompactContinue(sample);
    expect(phrases).toHaveLength(2);
    expect(phrases[0]?.tone).toBe('agree');
    expect(phrases[0]?.text).toBe('Sure, 7 works.');
    expect(phrases[1]?.tone).toBe('ask');
    expect(phrases[1]?.text).toBe('Do you prefer sushi?');
  });

  it('routes csk- keys to Cerebras, gsk_ keys to Groq, other client keys to Gemini, and defaults to server keys', () => {
    const serverKeys = {
      cerebrasKey: 'csk-srv',
      groqKey: 'gsk_srv',
      geminiKey: 'AIza_srv',
    };
    expect(resolveClientCredentials('csk-user789', serverKeys)).toEqual({
      cerebrasKey: 'csk-user789',
    });
    expect(resolveClientCredentials('gsk_user123', serverKeys)).toEqual({
      groqKey: 'gsk_user123',
    });
    expect(resolveClientCredentials('AIza_user456', serverKeys)).toEqual({
      geminiKey: 'AIza_user456',
    });
    expect(resolveClientCredentials(undefined, serverKeys)).toEqual(serverKeys);
    expect(resolveClientCredentials('  ', { geminiKey: 'AIza_srv' })).toEqual({
      geminiKey: 'AIza_srv',
    });
  });

  it('completes mid-word partialWord from context in offline fallback mode', async () => {
    const res = await handleExpandRequest(
      {
        mode: 'continue',
        context: 'do you want to eat broccoli pizza? i want you to suffer',
        typed: 'What’s the menu? i want to have brocc',
        partialWord: 'brocc',
      },
      undefined,
    );

    expect(res.mode).toBe('continue');
    expect(res.source).toBe('fallback');
    if (res.mode === 'continue') {
      expect(res.phrases).toHaveLength(5);
      for (const phrase of res.phrases) {
        expect(phrase.text.toLowerCase().startsWith('broccoli')).toBe(true);
      }
    }
  });

  it('instructs reusing the same real word and forbidding fake words for partialWord prompts', () => {
    const prompt = buildPrompt({
      mode: 'continue',
      context: 'want to suprise my brother together as to scare him?',
      typed: "When and where? let's pick a location. i was thinki",
      partialWord: 'thinki',
    });

    expect(prompt).toContain('SAME SPEAKER ONLY');
    expect(prompt).toContain('INDEPENDENT OPTIONS & NATURAL COUNT (1 to 5 lines)');
    expect(prompt).toContain('REAL, common English word');
    expect(prompt).toContain('Reuse the SAME word on every line if only one fits');
    expect(prompt).toContain('NEVER invent fake words');
    expect(prompt).toContain('"thinki"');
  });

  it('skips remaining Groq models and falls back to Gemini on blocked_api_access', async () => {
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (url.includes('api.groq.com')) {
        return new Response(
          JSON.stringify({ error: { code: 'blocked_api_access', message: 'Spend limit reached' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: [
                      'agree|0.40|thinking behind the door.',
                      'ask|0.25|thinking upstairs maybe?',
                      'playful|0.20|thinking in the hallway.',
                    ].join('\n'),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const res = await handleExpandRequest(
        {
          mode: 'continue',
          context: 'want to suprise my brother together as to scare him?',
          typed: "When and where? let's pick a location. i was thinki",
          partialWord: 'thinki',
        },
        { groqKey: 'gsk_test', geminiKey: 'AIza_test' },
      );

      const groqCalls = calls.filter((u) => u.includes('api.groq.com'));
      const geminiCalls = calls.filter((u) => u.includes('generativelanguage.googleapis.com'));
      expect(groqCalls).toHaveLength(1);
      expect(geminiCalls).toHaveLength(1);
      expect(res.source).toBe('gemini');
      expect(res.mode).toBe('continue');
      if (res.mode === 'continue') {
        expect(res.phrases).toHaveLength(3);
        expect(res.phrases[0]?.text).toBe('thinking behind the door.');
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('calls Cerebras qwen-3.8-27b first with reasoning_effort none and no disable_reasoning param', async () => {
    const originalFetch = globalThis.fetch;
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (typeof init?.body === 'string') {
        capturedBody = JSON.parse(init.body) as Record<string, unknown>;
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  'agree|0.40|sounds good to me.',
                  'ask|0.25|what time works?',
                ].join('\n'),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const res = await handleExpandRequest(
        { mode: 'continue', context: 'Coffee later?', typed: 'Yes' },
        { cerebrasKey: 'csk-test', groqKey: 'gsk_test', geminiKey: 'AIza_test' },
      );

      expect(capturedUrl).toBe('https://api.cerebras.ai/v1/chat/completions');
      expect(capturedBody.model).toBe('qwen-3.8-27b');
      expect(capturedBody.reasoning_effort).toBe('none');
      expect(capturedBody.max_completion_tokens).toBe(200);
      expect('disable_reasoning' in capturedBody).toBe(false);
      expect('include_reasoning' in capturedBody).toBe(false);
      expect(res.source).toBe('cerebras');
      expect(res.model).toBe('qwen-3.8-27b');
      if (res.mode === 'continue') {
        expect(res.phrases).toHaveLength(2);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('skips remaining Cerebras models and falls back to Groq on HTTP 402', async () => {
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (url.includes('api.cerebras.ai')) {
        return new Response(
          JSON.stringify({ error: { message: 'Insufficient credits' } }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: 'agree|0.42|down for that later.',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const res = await handleExpandRequest(
        { mode: 'continue', context: 'Coffee later?', typed: 'Yeah' },
        { cerebrasKey: 'csk-test', groqKey: 'gsk_test', geminiKey: 'AIza_test' },
      );

      const cerebrasCalls = calls.filter((u) => u.includes('api.cerebras.ai'));
      const groqCalls = calls.filter((u) => u.includes('api.groq.com'));
      expect(cerebrasCalls).toHaveLength(1);
      expect(groqCalls).toHaveLength(1);
      expect(res.source).toBe('groq');
      if (res.mode === 'continue') {
        expect(res.phrases[0]?.text).toBe('down for that later.');
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('switches buildPrompt between sentence-start, mid-sentence, and context-adaptive root modes', () => {
    const rootPrompt = buildPrompt({
      mode: 'root',
      context: 'write me a story that will make me happy about dogs',
      typed: '',
    });
    expect(rootPrompt).toContain('writing/story prompt');
    expect(rootPrompt).toContain('never drop a/an/the');
    expect(rootPrompt).toContain('ending in ., !, or ?');

    const afterSentence = buildPrompt({
      mode: 'continue',
      context: 'write me a story that will make me happy about dogs',
      typed: 'A golden retriever found a home.',
    });
    expect(afterSentence).toContain('SAME SPEAKER ONLY');
    expect(afterSentence).toContain('INDEPENDENT OPTIONS');
    expect(afterSentence).toContain('Start every line with a capital letter');
    expect(afterSentence).toContain('1 to 5 lines');
    expect(afterSentence).toContain('ending in ., !, or ?');

    const midSentence = buildPrompt({
      mode: 'continue',
      context: 'want to go beat up those bad guys?',
      typed: 'Count me in. gear up, we move at dawn. i will be',
    });
    expect(midSentence).toContain('SAME SPEAKER ONLY');
    expect(midSentence).toContain('INDEPENDENT OPTIONS & NATURAL COUNT (1 to 5 lines)');
    expect(midSentence).toContain('Start lowercase');
    expect(midSentence).toContain('ending cleanly with ., !, or ?');
  });

  it('recognizes DONE signal cleanly without false positives', () => {
    expect(isCompleteSignal('DONE')).toBe(true);
    expect(isCompleteSignal('  done.  ')).toBe(true);
    expect(isCompleteSignal('```\nDONE\n```')).toBe(true);
    expect(isCompleteSignal('agree|0.4|Done for the day.')).toBe(false);
    expect(isCompleteSignal('')).toBe(false);
  });

  it('includes DONE completion rule only on sentence-ending non-empty non-partial continuations', () => {
    const doneEligible = buildPrompt({
      mode: 'continue',
      context: 'would you like some water?',
      typed: 'Yes, please, cold water would be great.',
    });
    expect(doneEligible).toContain('output ONLY: DONE');

    const emptyTyped = buildPrompt({
      mode: 'continue',
      context: 'would you like some water?',
      typed: '',
    });
    expect(emptyTyped).not.toContain('output ONLY: DONE');

    const midSentence = buildPrompt({
      mode: 'continue',
      context: 'would you like some water?',
      typed: 'Yes, please bring',
    });
    expect(midSentence).not.toContain('output ONLY: DONE');

    const partial = buildPrompt({
      mode: 'continue',
      context: 'would you like some water?',
      typed: 'Yes, ple',
      partialWord: 'ple',
    });
    expect(partial).not.toContain('output ONLY: DONE');
  });

  it('filters redundant rephrases of the previous sentence without ever emptying the list', () => {
    const typed = "Yeah, I'm in — where are we thinking? Do you have a specific spot?";
    const kept = filterRedundantPhrases(
      [
        { text: 'Do you have a specific spot in mind?', weight: 0.4, tone: 'ask' },
        { text: 'I am flexible on the cuisine.', weight: 0.35, tone: 'pivot' },
        { text: 'Let me know the address.', weight: 0.25, tone: 'agree' },
      ],
      typed,
    );
    expect(kept.map((p) => p.text)).toEqual([
      'I am flexible on the cuisine.',
      'Let me know the address.',
    ]);

    const allRedundant = filterRedundantPhrases(
      [{ text: 'Do you have a specific spot in mind?', weight: 1, tone: 'ask' }],
      typed,
    );
    expect(allRedundant).toHaveLength(1);
  });

  it('returns complete: true and empty phrases without fallback when Cerebras emits DONE', async () => {
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'DONE' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const res = await handleExpandRequest(
        {
          mode: 'continue',
          context: 'would you like some water?',
          typed: 'Yes, please, cold water would be great.',
        },
        { cerebrasKey: 'csk-test', groqKey: 'gsk_test', geminiKey: 'AIza_test' },
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('api.cerebras.ai');
      expect(res.mode).toBe('continue');
      expect(res.source).toBe('cerebras');
      if (res.mode === 'continue') {
        expect(res.complete).toBe(true);
        expect(res.phrases).toEqual([]);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
