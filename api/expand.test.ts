import { describe, expect, it } from 'vitest';
import {
  handleExpandRequest,
  parseCompactContinue,
  parseCompactRoot,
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
});
