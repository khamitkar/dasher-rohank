import type {
  NodePayload,
  RawIntentSpec,
  RawPhraseSpec,
  ThoughtNode,
  ToneKey,
} from './types';

let nextNodeSeq = 1;

export function makeNodeId(prefix: string): string {
  nextNodeSeq += 1;
  return `${prefix}_${nextNodeSeq.toString(36)}`;
}

export interface WeightedItem<T> {
  readonly item: T;
  readonly weight: number;
}

export interface IntervalSlot<T> {
  readonly item: T;
  readonly lo: number;
  readonly hi: number;
}

/**
 * Arranges items center-outward by descending weight so the highest-probability
 * branch sits dead-center (spanning y = 0.50), #2 sits just above it, #3 just
 * below it, etc. Optionally reserves a bottom strip for the Spell A-Z escape lane.
 */
export function layoutCenterOutward<T>(
  items: readonly WeightedItem<T>[],
  bottomReserve = 0,
): IntervalSlot<T>[] {
  if (items.length === 0) return [];

  const clampedReserve = Math.max(0, Math.min(0.32, bottomReserve));
  const usableSpan = 1 - clampedReserve;

  const sorted = [...items]
    .map((entry) => ({
      item: entry.item,
      weight: Number.isFinite(entry.weight) && entry.weight > 0 ? entry.weight : 0.01,
    }))
    .sort((a, b) => b.weight - a.weight);

  // Place rank 0 in middle, rank 1 above, rank 2 below, rank 3 above, rank 4 below...
  const ordered: typeof sorted = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i];
    if (!entry) continue;
    if (i === 0) {
      ordered.push(entry);
    } else if (i % 2 === 1) {
      ordered.unshift(entry);
    } else {
      ordered.push(entry);
    }
  }

  const rawTotal = ordered.reduce((sum, e) => sum + e.weight, 0);
  const props = ordered.map((e) => e.weight / rawTotal);

  // Cap single-branch dominance when 2+ options exist so one heavily weighted
  // item never expands wide enough to surround the crosshair or auto-commit on arrival.
  if (props.length >= 2) {
    const maxShare = props.length === 2 ? 0.62 : 0.46;
    const clamped = new Array<boolean>(props.length).fill(false);
    for (let pass = 0; pass < props.length; pass += 1) {
      let excess = 0;
      let unclampedTotal = 0;
      for (let i = 0; i < props.length; i += 1) {
        if (clamped[i]) continue;
        const p = props[i] ?? 0;
        if (p > maxShare) {
          excess += p - maxShare;
          props[i] = maxShare;
          clamped[i] = true;
        } else {
          unclampedTotal += p;
        }
      }
      if (excess <= 1e-9 || unclampedTotal <= 1e-9) break;
      for (let i = 0; i < props.length; i += 1) {
        if (!clamped[i]) {
          const p = props[i] ?? 0;
          props[i] = p + (p / unclampedTotal) * excess;
        }
      }
    }
  }

  const result: IntervalSlot<T>[] = [];
  let cursor = 0;

  for (let i = 0; i < ordered.length; i += 1) {
    const entry = ordered[i];
    if (!entry) continue;
    const isLast = i === ordered.length - 1;
    const share = (props[i] ?? 0) * usableSpan;
    const hi = isLast ? usableSpan : cursor + share;
    result.push({ item: entry.item, lo: cursor, hi });
    cursor = hi;
  }

  return result;
}

export const SPELL_RESERVE = 0.075;

/**
 * Terminal children attached when the LLM signals a response is complete:
 * a soft end-stop card taking 80% plus the A-Z Spell escape lane below.
 */
export function buildCompletedChildren(nowMs: number): ThoughtNode[] {
  return [
    {
      id: makeNodeId('dn'),
      payload: { kind: 'complete' },
      lo: 0,
      hi: 0.8,
      bornAt: nowMs,
      children: [],
      expandState: 'ready',
    },
    {
      id: makeNodeId('sp'),
      payload: { kind: 'spell_gate' },
      lo: 0.8,
      hi: 1,
      bornAt: nowMs,
      children: null,
      expandState: 'idle',
    },
  ];
}

export function buildPhraseNodes(
  phrases: readonly RawPhraseSpec[],
  defaultTone: ToneKey,
  nowMs: number,
  includeSpellGate = true,
): ThoughtNode[] {
  const reserve = includeSpellGate ? (phrases.length === 1 ? 0.28 : SPELL_RESERVE) : 0;
  const slots = layoutCenterOutward(
    phrases.map((p) => ({ item: p, weight: p.weight })),
    reserve,
  );

  const nodes: ThoughtNode[] = slots.map((slot) => {
    const phrase = slot.item;
    const tone = phrase.tone ?? defaultTone;
    const hasNested = phrase.next && phrase.next.length > 0;
    const children = hasNested
      ? buildPhraseNodes(phrase.next ?? [], tone, nowMs, true)
      : null;

    const payload: NodePayload = {
      kind: 'phrase',
      text: phrase.text,
      tone,
      ...(phrase.endOfSentence ? { endOfSentence: true } : {}),
    };

    return {
      id: makeNodeId('ph'),
      payload,
      lo: slot.lo,
      hi: slot.hi,
      bornAt: nowMs,
      children,
      expandState: children ? 'ready' : 'idle',
    };
  });

  if (includeSpellGate) {
    const startLo = nodes.length > 0 ? (nodes[nodes.length - 1]?.hi ?? 1 - SPELL_RESERVE) : 0;
    nodes.push({
      id: makeNodeId('sp'),
      payload: { kind: 'spell_gate' },
      lo: startLo,
      hi: 1,
      bornAt: nowMs,
      children: null,
      expandState: 'idle',
    });
  }

  return nodes;
}

export function buildRootFromIntents(
  intents: readonly RawIntentSpec[],
  nowMs: number,
): ThoughtNode {
  const slots = layoutCenterOutward(
    intents.map((intent) => ({ item: intent, weight: intent.weight })),
    SPELL_RESERVE,
  );

  const children: ThoughtNode[] = slots.map((slot) => {
    const intent = slot.item;
    return {
      id: makeNodeId('in'),
      payload: { kind: 'intent', tag: intent.tag, tone: intent.tone },
      lo: slot.lo,
      hi: slot.hi,
      bornAt: nowMs,
      children: buildPhraseNodes(intent.phrases, intent.tone, nowMs, true),
      expandState: 'ready',
    };
  });

  const startLo = children.length > 0 ? (children[children.length - 1]?.hi ?? 1 - SPELL_RESERVE) : 0;
  children.push({
    id: makeNodeId('sp'),
    payload: { kind: 'spell_gate' },
    lo: startLo,
    hi: 1,
    bornAt: nowMs,
    children: null,
    expandState: 'idle',
  });

  return {
    id: makeNodeId('rt'),
    payload: { kind: 'root' },
    lo: 0,
    hi: 1,
    bornAt: nowMs,
    children,
    expandState: 'ready',
  };
}

// Compact English unigram + bigram character predictor for instant 0ms Spell A-Z escape lane
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz '.split('');

const UNIGRAM: Readonly<Record<string, number>> = {
  ' ': 17.5,
  e: 11.2,
  t: 8.2,
  a: 7.4,
  o: 6.9,
  i: 6.5,
  n: 6.3,
  s: 5.8,
  h: 5.4,
  r: 5.4,
  d: 3.8,
  l: 3.6,
  c: 2.6,
  u: 2.5,
  m: 2.3,
  w: 2.1,
  f: 2.0,
  g: 1.9,
  y: 1.8,
  p: 1.8,
  b: 1.4,
  v: 0.95,
  k: 0.75,
  j: 0.25,
  x: 0.2,
  q: 0.15,
  z: 0.15,
};

const BIGRAM_BOOST: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  ' ': { t: 14, a: 11, i: 10, s: 8, w: 7, o: 7, h: 6, c: 6, m: 5, b: 5, f: 4, p: 4, d: 4, l: 3, n: 3, r: 3, y: 3, g: 3 },
  a: { n: 15, r: 10, t: 11, l: 8, s: 7, d: 5, i: 4, y: 4, c: 4, m: 4, ' ': 6 },
  b: { e: 18, a: 10, o: 9, u: 8, i: 6, r: 6, l: 5, y: 4 },
  c: { o: 14, h: 12, a: 11, e: 11, k: 7, t: 6, r: 5, l: 5, i: 5, u: 4 },
  d: { ' ': 28, e: 14, i: 10, o: 8, a: 7, s: 4, r: 3, y: 3 },
  e: { ' ': 24, r: 14, n: 11, s: 10, d: 9, a: 6, l: 5, t: 4, c: 4, m: 3, v: 3 },
  f: { o: 16, r: 12, i: 11, e: 10, a: 8, u: 5, ' ': 10, t: 4 },
  g: { ' ': 18, e: 12, o: 11, h: 9, r: 8, a: 7, i: 6, s: 4 },
  h: { e: 28, a: 15, i: 13, o: 10, ' ': 9, t: 4, u: 3 },
  i: { n: 18, s: 11, t: 11, c: 7, l: 6, o: 6, e: 5, r: 5, d: 5, m: 4, g: 4, ' ': 4 },
  j: { u: 25, o: 18, a: 16, e: 14, i: 5 },
  k: { ' ': 20, e: 18, i: 12, s: 8, n: 7, a: 5, o: 4 },
  l: { e: 15, i: 12, ' ': 14, l: 11, a: 9, o: 9, y: 8, d: 6 },
  m: { e: 18, a: 15, o: 12, i: 10, ' ': 12, p: 5, u: 5, y: 5 },
  n: { ' ': 22, d: 14, g: 12, t: 12, e: 9, o: 7, i: 6, s: 6, a: 5, c: 4 },
  o: { n: 15, r: 12, u: 11, ' ': 14, f: 10, t: 7, m: 6, l: 5, w: 6, d: 4, p: 4, o: 5 },
  p: { e: 14, r: 14, o: 12, a: 11, l: 8, i: 6, p: 5, ' ': 7, h: 5 },
  q: { u: 65, a: 2, i: 2 },
  r: { e: 18, ' ': 15, i: 10, o: 10, a: 10, s: 6, t: 6, y: 5, d: 4, n: 4 },
  s: { ' ': 28, t: 12, e: 11, h: 8, o: 7, i: 7, a: 6, u: 5, p: 4, s: 5, c: 4 },
  t: { h: 24, ' ': 20, e: 11, o: 11, i: 10, a: 6, r: 6, s: 5, y: 4 },
  u: { r: 13, s: 12, t: 12, n: 11, l: 8, p: 6, ' ': 10, c: 5, g: 5, m: 4 },
  v: { e: 40, i: 16, a: 10, o: 8, ' ': 3 },
  w: { h: 18, a: 17, i: 15, e: 15, o: 12, ' ': 8, n: 4 },
  x: { t: 18, p: 14, c: 12, i: 10, ' ': 16, a: 8, e: 8 },
  y: { ' ': 42, o: 14, e: 9, s: 6, i: 5, a: 4 },
  z: { e: 24, a: 16, i: 14, o: 12, z: 8, ' ': 8 },
};

const SPELL_EXIT_RESERVE = 0.14;

/**
 * Generates an alphabetical character distribution inside the Spell A-Z escape room,
 * with a top return corridor ("Back to Thoughts") whenever at least one letter has been spelled.
 */
export function buildSpellChildren(
  prevChar: string,
  allowExitToThoughts: boolean,
  nowMs: number,
): ThoughtNode[] {
  const key = prevChar.toLowerCase();
  const boostTable = BIGRAM_BOOST[key];

  const weights = ALPHABET.map((ch) => {
    const base = UNIGRAM[ch] ?? 0.5;
    const boost = boostTable?.[ch] ?? 0;
    // Blend unigram with bigram boost and keep floor so rare letters remain reachable
    return Math.max(0.35, base * 0.45 + boost * 1.15);
  });

  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  const startY = allowExitToThoughts ? SPELL_EXIT_RESERVE : 0;
  const usable = 1 - startY;

  const nodes: ThoughtNode[] = [];
  if (allowExitToThoughts) {
    nodes.push({
      id: makeNodeId('ex'),
      payload: { kind: 'spell_exit' },
      lo: 0,
      hi: SPELL_EXIT_RESERVE,
      bornAt: nowMs,
      children: null,
      expandState: 'idle',
    });
  }

  let cursor = startY;
  for (let i = 0; i < ALPHABET.length; i += 1) {
    const ch = ALPHABET[i];
    const w = weights[i];
    if (ch === undefined || w === undefined) continue;
    const isLast = i === ALPHABET.length - 1;
    const hi = isLast ? 1 : cursor + (w / totalWeight) * usable;
    nodes.push({
      id: makeNodeId('ch'),
      payload: { kind: 'char', ch },
      lo: cursor,
      hi,
      bornAt: nowMs,
      children: null,
      expandState: 'idle',
    });
    cursor = hi;
  }

  return nodes;
}
