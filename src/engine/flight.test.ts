import { describe, expect, it } from 'vitest';
import {
  attachChildren,
  boxLeftEdge,
  composeTextFromNodes,
  computeLatencyCappedMaxRate,
  createEngine,
  HARD_MAX_ZOOM_RATE,
  MIN_ZOOM_RATE_CAP,
  resetPendingNode,
  stepFlight,
  undoLastCommit,
} from './flight';
import {
  buildCompletedChildren,
  buildPhraseNodes,
  buildRootFromIntents,
  buildSpellChildren,
  layoutCenterOutward,
  SPELL_RESERVE,
} from './layout';
import { CONTEXT_PRESETS } from './presets';
import { assignSiblingColorIds } from './renderer';
import type { ThoughtNode } from './types';

function makeDinnerEngine() {
  const preset = CONTEXT_PRESETS[0];
  if (!preset) throw new Error('Missing preset');
  return createEngine(buildRootFromIntents(preset.intents, 0));
}

describe('layoutCenterOutward', () => {
  it('places highest-weight item spanning center y = 0.5 and partitions [0, 1 - reserve] exactly', () => {
    const slots = layoutCenterOutward(
      [
        { item: 'A', weight: 0.5 },
        { item: 'B', weight: 0.2 },
        { item: 'C', weight: 0.15 },
        { item: 'D', weight: 0.1 },
        { item: 'E', weight: 0.05 },
      ],
      SPELL_RESERVE,
    );

    expect(slots).toHaveLength(5);
    expect(slots[0]?.lo).toBeCloseTo(0, 10);
    for (let i = 1; i < slots.length; i += 1) {
      expect(slots[i]?.lo).toBeCloseTo(slots[i - 1]?.hi ?? -1, 10);
    }
    expect(slots[slots.length - 1]?.hi).toBeCloseTo(1 - SPELL_RESERVE, 10);

    const topSlot = slots.find((s) => s.item === 'A');
    expect(topSlot).toBeDefined();
    expect(topSlot?.lo).toBeLessThan(0.5);
    expect(topSlot?.hi).toBeGreaterThan(0.5);
  });

  it('guarantees Spell A-Z children sum cleanly to 1.0 with top exit lane when allowed', () => {
    const kids = buildSpellChildren('t', true, 0);
    expect(kids[0]?.payload.kind).toBe('spell_exit');
    expect(kids[0]?.lo).toBe(0);
    expect(kids[kids.length - 1]?.hi).toBeCloseTo(1, 10);

    // After 't', 'h' should get much more room than 'z'
    const hNode = kids.find((k) => k.payload.kind === 'char' && k.payload.ch === 'h');
    const zNode = kids.find((k) => k.payload.kind === 'char' && k.payload.ch === 'z');
    expect((hNode?.hi ?? 0) - (hNode?.lo ?? 0)).toBeGreaterThan(
      ((zNode?.hi ?? 0) - (zNode?.lo ?? 0)) * 5,
    );
  });
});

describe('flight engine invariants', () => {
  it('flying straight right commits the top center-ranked intent and opening phrase', () => {
    const engine = makeDinnerEngine();

    for (let i = 0; i < 180; i += 1) {
      stepFlight(engine, {
        px: 0.85,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1,
        nowMs: i * 16,
      });
    }

    expect(engine.committedText.length).toBeGreaterThan(5);
    expect(engine.committedText).toContain("Yeah, I'm in");
  });

  it('rewinding left cleanly un-commits back to empty string with zero stuck state', () => {
    const engine = makeDinnerEngine();

    // Fly deep forward (triggers re-rooting!)
    for (let i = 0; i < 240; i += 1) {
      stepFlight(engine, {
        px: 0.9,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1.2,
        nowMs: i * 16,
      });
    }

    expect(engine.committedText.length).toBeGreaterThan(10);
    expect(engine.ancestors.length).toBeGreaterThan(0);

    // Now rewind left all the way back to start
    for (let i = 0; i < 360; i += 1) {
      stepFlight(engine, {
        px: 0.02,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1.2,
        nowMs: (240 + i) * 16,
      });
    }

    expect(engine.ancestors).toHaveLength(0);
    expect(engine.committedText).toBe('');
    expect(engine.rootY0).toBeCloseTo(0, 4);
    expect(engine.rootY1).toBeCloseTo(1, 4);
  });

  it('is frame-rate independent (1 step of dt matches 2 steps of dt/2 when zooming straight)', () => {
    const e1 = makeDinnerEngine();
    const e2 = makeDinnerEngine();

    stepFlight(e1, {
      px: 0.78,
      py: 0.42,
      active: true,
      dt: 0.04,
      commitX: 0.28,
      speedMultiplier: 1,
      nowMs: 40,
    });

    stepFlight(e2, {
      px: 0.78,
      py: 0.42,
      active: true,
      dt: 0.02,
      commitX: 0.28,
      speedMultiplier: 1,
      nowMs: 20,
    });
    stepFlight(e2, {
      px: 0.78,
      py: 0.42,
      active: true,
      dt: 0.02,
      commitX: 0.28,
      speedMultiplier: 1,
      nowMs: 40,
    });

    expect(e1.rootY0).toBeCloseTo(e2.rootY0, 5);
    expect(e1.rootY1).toBeCloseTo(e2.rootY1, 5);
  });

  it('enforces Spatial Stability Iron Law: refuses to overwrite already-expanded nodes', () => {
    const engine = makeDinnerEngine();
    const firstIntent = engine.root.children?.[0];
    expect(firstIntent).toBeDefined();
    if (!firstIntent) return;

    const alreadyExpanded = attachChildren(
      engine,
      firstIntent.id,
      buildPhraseNodes([{ text: 'Hijack', weight: 1 }], 'neutral', 100),
    );
    expect(alreadyExpanded).toBe(false);

    // Leaf phrase without children CAN be expanded exactly once
    const leafPhrase = firstIntent.children?.[0]?.children?.[0];
    expect(leafPhrase?.children).toBeNull();
    if (!leafPhrase) return;

    const firstAttach = attachChildren(
      engine,
      leafPhrase.id,
      buildPhraseNodes([{ text: 'Fresh thought', weight: 1 }], 'agree', 200),
    );
    expect(firstAttach).toBe(true);

    const secondAttach = attachChildren(
      engine,
      leafPhrase.id,
      buildPhraseNodes([{ text: 'Late overwrite', weight: 1 }], 'decline', 300),
    );
    expect(secondAttach).toBe(false);
  });

  it('discovers prefetch candidates for approaching unexpanded phrase leaves', () => {
    const engine = makeDinnerEngine();
    let seenCandidate = false;

    for (let i = 0; i < 180; i += 1) {
      const res = stepFlight(engine, {
        px: 0.85,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1,
        nowMs: i * 16,
      });
      if (res.prefetchCandidates.length > 0) {
        seenCandidate = true;
        break;
      }
    }

    expect(seenCandidate).toBe(true);
  });

  it('auto-expands the Spell A-Z escape gate locally when steering down into it', () => {
    const engine = makeDinnerEngine();

    // Steer down into the bottom Spell A-Z lane
    for (let i = 0; i < 120; i += 1) {
      stepFlight(engine, {
        px: 0.82,
        py: 0.96,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1,
        nowMs: i * 16,
      });
    }

    const spellGate = engine.root.children?.find((c) => c.payload.kind === 'spell_gate');
    // Either still visible and expanded, or we already re-rooted into it!
    const enteredOrExpanded =
      engine.inSpellMode ||
      engine.root.payload.kind === 'spell_gate' ||
      (spellGate !== undefined && spellGate.children !== null && spellGate.children.length >= 27);
    expect(enteredOrExpanded).toBe(true);
  });

  it('joins phrases, punctuation, and spelled words cleanly', () => {
    const nodes: ThoughtNode[] = [
      { id: '1', payload: { kind: 'intent', tag: 'Yes', tone: 'agree' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '2', payload: { kind: 'phrase', text: 'Sounds good,', tone: 'agree' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '3', payload: { kind: 'spell_gate' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '4', payload: { kind: 'char', ch: 't' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '5', payload: { kind: 'char', ch: 'o' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '6', payload: { kind: 'char', ch: 'i' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '7', payload: { kind: 'char', ch: 't' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '8', payload: { kind: 'spell_exit' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
      { id: '9', payload: { kind: 'phrase', text: 'at 7:30?', tone: 'agree' }, lo: 0, hi: 1, bornAt: 0, children: null, expandState: 'ready' },
    ];

    expect(composeTextFromNodes(nodes)).toBe('Sounds good, toit at 7:30?');
  });

  it('undoLastCommit steps back cleanly from committed text', () => {
    const engine = makeDinnerEngine();
    for (let i = 0; i < 160; i += 1) {
      stepFlight(engine, {
        px: 0.85,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1,
        nowMs: i * 16,
      });
    }
    const before = engine.committedText;
    expect(before.length).toBeGreaterThan(5);

    const didUndo = undoLastCommit(engine, 0.28);
    expect(didUndo).toBe(true);
    expect(engine.committedText.length).toBeLessThanOrEqual(before.length);
  });

  it('Frontier Brake halts cleanly before blank-wall blowout and prevents phantom commits when Gemini arrives late', () => {
    const engine = makeDinnerEngine();
    let seenHorizonBrake = false;
    const discoveredIds: string[] = [];

    // Fly full-speed right for 6 full seconds without answering any prefetch requests
    for (let i = 0; i < 360; i += 1) {
      const res = stepFlight(engine, {
        px: 0.96,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1.5,
        maxZoomRate: computeLatencyCappedMaxRate(900, 1.5),
        nowMs: i * 16,
      });
      if (res.waitingOnHorizon) seenHorizonBrake = true;
      for (const c of res.prefetchCandidates) {
        discoveredIds.push(c.nodeId);
      }
    }

    expect(seenHorizonBrake).toBe(true);
    expect(discoveredIds.length).toBeGreaterThan(0);
    // Must NEVER re-root onto an unexpanded leaf
    expect(engine.root.children).not.toBeNull();
    expect(engine.root.children?.length ?? 0).toBeGreaterThan(0);

    // Find the deepest node along center y = 0.5 and confirm its height is bounded (<= 0.70)
    let curr = engine.root;
    let y0 = engine.rootY0;
    let y1 = engine.rootY1;
    while (curr.children && curr.children.length > 0) {
      const span = y1 - y0;
      const next = curr.children.find((c) => y0 + c.lo * span <= 0.5 && 0.5 <= y0 + c.hi * span);
      if (!next) break;
      const nextY0 = y0 + next.lo * span;
      const nextY1 = y0 + next.hi * span;
      curr = next;
      y0 = nextY0;
      y1 = nextY1;
    }

    const leafH = y1 - y0;
    expect(curr.children).toBeNull();
    expect(leafH).toBeGreaterThan(0.45);
    expect(leafH).toBeLessThanOrEqual(0.70);

    const textBeforeArrival = engine.committedText;

    // Now simulate Gemini finally streaming in 5 fresh continuation phrases
    const freshKids = buildPhraseNodes(
      [
        { text: 'how about 7:30?', weight: 0.34, tone: 'ask' },
        { text: 'somewhere close by?', weight: 0.24, tone: 'ask' },
        { text: 'I am starving.', weight: 0.18, tone: 'playful' },
        { text: 'can we pick Thai?', weight: 0.14, tone: 'pivot' },
        { text: 'let me grab a jacket.', weight: 0.10, tone: 'agree' },
      ],
      'agree',
      6000,
      true,
    );
    const attached = attachChildren(engine, curr.id, freshKids);
    expect(attached).toBe(true);

    // Verify EVERY newly arrived phrase sits strictly right of desktop commitX (0.28) -> visibly rendered & uncommitted!
    for (const child of freshKids) {
      if (child.payload.kind === 'phrase') {
        const chH = (child.hi - child.lo) * leafH;
        expect(boxLeftEdge(chH)).toBeGreaterThan(0.28);
      }
    }

    // Step one frame: ZERO phantom commits on arrival!
    const afterArrival = stepFlight(engine, {
      px: 0.96,
      py: 0.5,
      active: true,
      dt: 1 / 60,
      commitX: 0.28,
      speedMultiplier: 1.5,
      maxZoomRate: computeLatencyCappedMaxRate(900, 1.5),
      nowMs: 6016,
    });
    expect(afterArrival.waitingOnHorizon).toBe(false);
    expect(engine.committedText).toBe(textBeforeArrival);

    // Continue flying straight right for 2 seconds -> smoothly commits the top center Gemini phrase!
    for (let i = 0; i < 120; i += 1) {
      stepFlight(engine, {
        px: 0.9,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1.0,
        maxZoomRate: computeLatencyCappedMaxRate(900, 1.0),
        nowMs: 6032 + i * 16,
      });
    }
    expect(engine.committedText).toContain('How about 7:30?');
  });

  it('caps max zoom speed to live generation latency plus next-3-month improvement headroom', () => {
    // At live 250ms Groq LPU speed: 1.0x stays at ergonomic cruise cap (~1.85/s), 1.5x <= HARD_MAX_ZOOM_RATE
    const cruise250 = computeLatencyCappedMaxRate(250, 1.0);
    const max250 = computeLatencyCappedMaxRate(250, 1.5);
    expect(cruise250).toBeCloseTo(1.85, 2);
    expect(max250).toBeGreaterThan(cruise250);
    expect(max250).toBeLessThanOrEqual(HARD_MAX_ZOOM_RATE);

    // At live 660ms Gemini Flash-Lite speed: 1.0x cruises ~1.39 nats/s
    const cruise660 = computeLatencyCappedMaxRate(660, 1.0);
    expect(cruise660).toBeGreaterThan(1.3);
    expect(cruise660).toBeLessThan(1.45);

    // At 900ms: adapts smoothly (~1.02 nats/s at 1.0x)
    const cruise900 = computeLatencyCappedMaxRate(900, 1.0);
    expect(cruise900).toBeGreaterThan(0.95);
    expect(cruise900).toBeLessThan(1.1);

    // Slow model (2000ms): automatically throttles even at 1.5x so zoom cannot wildly outrun model
    const slowMax = computeLatencyCappedMaxRate(2000, 1.5);
    expect(slowMax).toBeLessThan(0.85);
    expect(slowMax).toBeGreaterThanOrEqual(MIN_ZOOM_RATE_CAP);

    // Extreme inputs stay safely bounded
    expect(computeLatencyCappedMaxRate(100, 5.0)).toBeLessThanOrEqual(HARD_MAX_ZOOM_RATE);
    expect(computeLatencyCappedMaxRate(5000, 0.2)).toBeGreaterThanOrEqual(MIN_ZOOM_RATE_CAP);
  });

  it('resetPendingNode recovers stalled prefetches back to idle so they re-trigger cleanly', () => {
    const engine = makeDinnerEngine();
    let candidateId: string | null = null;

    for (let i = 0; i < 180 && !candidateId; i += 1) {
      const res = stepFlight(engine, {
        px: 0.85,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1,
        nowMs: i * 16,
      });
      candidateId = res.prefetchCandidates[0]?.nodeId ?? null;
    }

    expect(candidateId).not.toBeNull();
    if (!candidateId) return;

    resetPendingNode(engine, candidateId);

    const nextStep = stepFlight(engine, {
      px: 0.85,
      py: 0.5,
      active: false,
      dt: 1 / 60,
      commitX: 0.28,
      speedMultiplier: 1,
      nowMs: 4000,
    });
    expect(nextStep.prefetchCandidates.some((c) => c.nodeId === candidateId)).toBe(true);
  });

  it('warms prefetch candidates on frame 1 for a lean 2-level root (I + P, no N)', () => {
    const leanRoot = buildRootFromIntents(
      [
        {
          tag: 'Hard pass',
          tone: 'decline',
          weight: 0.4,
          phrases: [
            { text: 'Absolutely not, clowns are creepy.', weight: 0.5 },
            { text: 'Hard pass on that.', weight: 0.3 },
            { text: 'No way, nightmare fuel.', weight: 0.2 },
          ],
        },
        {
          tag: 'Ask why',
          tone: 'ask',
          weight: 0.25,
          phrases: [
            { text: 'Why scary clowns though?', weight: 0.6 },
            { text: 'Are you serious right now?', weight: 0.4 },
          ],
        },
      ],
      0,
    );

    const engine = createEngine(leanRoot);
    const firstFrame = stepFlight(engine, {
      px: 0.5,
      py: 0.5,
      active: false,
      dt: 1 / 60,
      commitX: 0.28,
      speedMultiplier: 1,
      nowMs: 16,
    });

    expect(firstFrame.prefetchCandidates).toHaveLength(1);
    expect(firstFrame.prefetchCandidates[0]?.intentTag).toBe('Hard pass');
    expect(firstFrame.prefetchCandidates[0]?.fullText).toBe('Hard pass on that.');
  });

  it('keeps 6-second deep flight prefetch volume <= 12 calls while preserving full accumulated context', () => {
    const engine = makeDinnerEngine();
    const scheduled: Array<{ at: number; nodeId: string; depth: number }> = [];
    const seenPrefetches: Array<{ anc: number; fullText: string }> = [];
    let totalPrefetches = 0;

    for (let f = 0; f < 360; f += 1) {
      const now = f * (1000 / 60);
      for (let i = scheduled.length - 1; i >= 0; i -= 1) {
        const item = scheduled[i];
        if (item && item.at <= now) {
          scheduled.splice(i, 1);
          attachChildren(
            engine,
            item.nodeId,
            buildPhraseNodes(
              [
                { text: `step-${item.depth}`, weight: 0.4, tone: 'agree' },
                { text: `alt-${item.depth}`, weight: 0.25, tone: 'pivot' },
                { text: `ask-${item.depth}`, weight: 0.15, tone: 'ask' },
                { text: `no-${item.depth}`, weight: 0.12, tone: 'decline' },
                { text: `fun-${item.depth}`, weight: 0.08, tone: 'playful' },
              ],
              'agree',
              now,
              true,
            ),
          );
        }
      }

      const res = stepFlight(engine, {
        px: 0.85,
        py: 0.5,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1.0,
        maxZoomRate: computeLatencyCappedMaxRate(250, 1.0),
        nowMs: now,
      });

      for (const c of res.prefetchCandidates) {
        totalPrefetches += 1;
        seenPrefetches.push({ anc: engine.ancestors.length, fullText: c.fullText });
        const depth = c.fullText.split('step-').length;
        scheduled.push({ at: now + 220, nodeId: c.nodeId, depth });
      }
    }

    expect(totalPrefetches).toBeGreaterThan(0);
    expect(totalPrefetches).toBeLessThanOrEqual(12);
    expect(engine.stats.committedWords).toBeGreaterThanOrEqual(12);

    const deepCalls = seenPrefetches.filter((p) => p.anc >= 2);
    expect(deepCalls.length).toBeGreaterThan(0);
    for (const call of deepCalls) {
      expect(call.fullText).toContain("Yeah, I'm in —");
      expect(call.fullText).toContain('where are we thinking?');
    }
  });

  it('merges mid-word spell_exit completions cleanly without duplicating prefix or inserting extra space', () => {
    const mkChars = (str: string): ThoughtNode[] =>
      str.split('').map((ch, idx) => ({
        id: `c_${idx}`,
        payload: { kind: 'char', ch },
        lo: 0,
        hi: 1,
        bornAt: 0,
        children: null,
        expandState: 'ready',
      }));

    const mkNode = (id: string, payload: ThoughtNode['payload']): ThoughtNode => ({
      id,
      payload,
      lo: 0,
      hi: 1,
      bornAt: 0,
      children: null,
      expandState: 'ready',
    });

    // 1. Classic broccoli case: lowercase partial merged with lowercase completion
    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'What’s the menu?', tone: 'ask' }),
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('i want to have brocc'),
        mkNode('ex', { kind: 'spell_exit' }),
        mkNode('p2', { kind: 'phrase', text: 'broccoli pasta instead.', tone: 'pivot' }),
      ]),
    ).toBe('What’s the menu? i want to have broccoli pasta instead.');

    // 2. Preserves lowercase when model capitalizes mid-sentence word
    expect(
      composeTextFromNodes([
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('i want to have brocc'),
        mkNode('ex', { kind: 'spell_exit' }),
        mkNode('p2', { kind: 'phrase', text: 'Broccoli pasta instead.', tone: 'pivot' }),
      ]),
    ).toBe('i want to have broccoli pasta instead.');

    // 3. Complete word repeated by model -> deduplicates cleanly
    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'Sounds good,', tone: 'agree' }),
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('toit'),
        mkNode('ex', { kind: 'spell_exit' }),
        mkNode('p2', { kind: 'phrase', text: 'toit at 7:30?', tone: 'agree' }),
      ]),
    ).toBe('Sounds good, toit at 7:30?');

    // 4. Complete word NOT repeated -> inserts single space
    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'Sounds good,', tone: 'agree' }),
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('toit'),
        mkNode('ex', { kind: 'spell_exit' }),
        mkNode('p2', { kind: 'phrase', text: 'at 7:30?', tone: 'agree' }),
      ]),
    ).toBe('Sounds good, toit at 7:30?');

    // 5. Trailing space before spell_exit -> no double space
    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'Sounds good,', tone: 'agree' }),
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('toit '),
        mkNode('ex', { kind: 'spell_exit' }),
        mkNode('p2', { kind: 'phrase', text: 'at 7:30?', tone: 'agree' }),
      ]),
    ).toBe('Sounds good, toit at 7:30?');

    // 6. Never clobbers standalone 'I' or 'a'
    expect(
      composeTextFromNodes([
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('I'),
        mkNode('ex', { kind: 'spell_exit' }),
        mkNode('p2', { kind: 'phrase', text: 'in fact love it', tone: 'agree' }),
      ]),
    ).toBe('I in fact love it');
    expect(
      composeTextFromNodes([
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('want a'),
        mkNode('ex', { kind: 'spell_exit' }),
        mkNode('p2', { kind: 'phrase', text: 'apple pie', tone: 'agree' }),
      ]),
    ).toBe('want a apple pie');
  });

  it('emits partialWord (and clears stale intentTag) when steering into spell_exit mid-word, and omits it after a space', () => {
    const buildChain = (spelled: string) => {
      const exitNode: ThoughtNode = {
        id: 'exit_node',
        payload: { kind: 'spell_exit' },
        lo: 0,
        hi: 0.25,
        bornAt: 0,
        children: null,
        expandState: 'idle',
      };
      const tailChar: ThoughtNode = {
        id: 'ch_last',
        payload: { kind: 'char', ch: spelled[spelled.length - 1] ?? ' ' },
        lo: 0,
        hi: 1,
        bornAt: 0,
        children: [exitNode],
        expandState: 'ready',
      };
      const prefixChars: ThoughtNode[] = spelled
        .slice(0, -1)
        .split('')
        .map((ch, idx) => ({
          id: `ch_${idx}`,
          payload: { kind: 'char', ch },
          lo: 0,
          hi: 1,
          bornAt: 0,
          children: null,
          expandState: 'ready',
        }));
      const intentNode: ThoughtNode = {
        id: 'in_ask',
        payload: { kind: 'intent', tag: 'Ask', tone: 'ask' },
        lo: 0,
        hi: 1,
        bornAt: 0,
        children: null,
        expandState: 'ready',
      };
      const menuNode: ThoughtNode = {
        id: 'ph_menu',
        payload: { kind: 'phrase', text: 'What’s the menu?', tone: 'ask' },
        lo: 0,
        hi: 1,
        bornAt: 0,
        children: null,
        expandState: 'ready',
      };
      const gateNode: ThoughtNode = {
        id: 'sg_1',
        payload: { kind: 'spell_gate' },
        lo: 0,
        hi: 1,
        bornAt: 0,
        children: null,
        expandState: 'ready',
      };
      const engine = createEngine(tailChar);
      engine.ancestors = [
        { node: intentNode, childIndex: 0 },
        { node: menuNode, childIndex: 0 },
        { node: gateNode, childIndex: 0 },
        ...prefixChars.map((n) => ({ node: n, childIndex: 0 })),
      ];
      return engine;
    };

    const midWordEngine = buildChain('i want to have brocc');
    const midRes = stepFlight(midWordEngine, {
      px: 0.8,
      py: 0.1,
      active: true,
      dt: 1 / 60,
      commitX: 0.28,
      speedMultiplier: 1,
      nowMs: 16,
    });
    expect(midRes.prefetchCandidates).toHaveLength(1);
    expect(midRes.prefetchCandidates[0]?.partialWord).toBe('brocc');
    expect(midRes.prefetchCandidates[0]?.intentTag).toBe('');
    expect(midRes.prefetchCandidates[0]?.fullText).toBe('What’s the menu? i want to have brocc');

    const spacedEngine = buildChain('i want to have broccoli ');
    const spacedRes = stepFlight(spacedEngine, {
      px: 0.8,
      py: 0.1,
      active: true,
      dt: 1 / 60,
      commitX: 0.28,
      speedMultiplier: 1,
      nowMs: 16,
    });
    expect(spacedRes.prefetchCandidates).toHaveLength(1);
    expect(spacedRes.prefetchCandidates[0]?.partialWord).toBeUndefined();
    expect(spacedRes.prefetchCandidates[0]?.intentTag).toBe('Ask');
  });

  it('capitalizes phrase starts after sentence-ending punctuation without altering mid-sentence, abbreviations, or spelled chars', () => {
    const mkNode = (id: string, payload: ThoughtNode['payload']): ThoughtNode => ({
      id,
      payload,
      lo: 0,
      hi: 1,
      bornAt: 0,
      children: null,
      expandState: 'ready',
    });
    const mkChars = (text: string): ThoughtNode[] =>
      text.split('').map((ch, idx) => mkNode(`sc_${idx}`, { kind: 'char', ch }));

    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'A golden retriever found a home.', tone: 'agree' }),
        mkNode('p2', { kind: 'phrase', text: 'he wagged his tail.', tone: 'agree' }),
      ]),
    ).toBe('A golden retriever found a home. He wagged his tail.');

    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'Wait up!', tone: 'playful' }),
        mkNode('p2', { kind: 'phrase', text: 'are you ready?', tone: 'ask' }),
        mkNode('p3', { kind: 'phrase', text: 'yes, let us go.', tone: 'agree' }),
      ]),
    ).toBe('Wait up! Are you ready? Yes, let us go.');

    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'I will be', tone: 'agree' }),
        mkNode('p2', { kind: 'phrase', text: 'there soon.', tone: 'agree' }),
      ]),
    ).toBe('I will be there soon.');

    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'Meet Dr.', tone: 'neutral' }),
        mkNode('p2', { kind: 'phrase', text: 'smith at 5.', tone: 'neutral' }),
      ]),
    ).toBe('Meet Dr. smith at 5.');

    expect(
      composeTextFromNodes([
        mkNode('p1', { kind: 'phrase', text: 'Hello.', tone: 'agree' }),
        mkNode('sg', { kind: 'spell_gate' }),
        ...mkChars('abc'),
      ]),
    ).toBe('Hello. abc');
  });

  it('keeps dominant intent strictly right of crosshair when fully zoomed out on skewed prompts', () => {
    const skewedRoot = buildRootFromIntents(
      [
        { tag: 'Yes', tone: 'agree', weight: 0.85, phrases: [{ text: 'Yes, please.', weight: 1, tone: 'agree' }] },
        { tag: 'No', tone: 'decline', weight: 0.05, phrases: [{ text: 'No thanks.', weight: 1, tone: 'decline' }] },
        { tag: 'Sparkling', tone: 'ask', weight: 0.04, phrases: [{ text: 'Is it sparkling?', weight: 1, tone: 'ask' }] },
        { tag: 'Later', tone: 'pivot', weight: 0.03, phrases: [{ text: 'Maybe later.', weight: 1, tone: 'pivot' }] },
        { tag: 'Playful', tone: 'playful', weight: 0.03, phrases: [{ text: 'Only with ice!', weight: 1, tone: 'playful' }] },
      ],
      0,
    );

    const children = skewedRoot.children ?? [];
    for (const child of children) {
      if (child.payload.kind === 'intent') {
        expect(boxLeftEdge(child.hi - child.lo)).toBeGreaterThan(0.35);
      }
    }
  });

  it('brakes softly on complete end-stop with zero extra text or prefetches, while allowing A-Z spell entry', () => {
    const p1: ThoughtNode = {
      id: 'p1',
      payload: { kind: 'phrase', text: 'Yes, please, cold water would be great.', tone: 'agree' },
      lo: 0.25,
      hi: 0.75,
      bornAt: 0,
      children: buildCompletedChildren(100),
      expandState: 'ready',
    };
    const root: ThoughtNode = {
      id: 'rt',
      payload: { kind: 'root' },
      lo: 0,
      hi: 1,
      bornAt: 0,
      children: [p1],
      expandState: 'ready',
    };

    const engine = createEngine(root);
    const prefetched: string[] = [];
    for (let i = 0; i < 180; i += 1) {
      const res = stepFlight(engine, {
        px: 0.92,
        py: 0.4,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1.2,
        nowMs: i * 16,
      });
      expect(res.waitingOnHorizon).toBe(false);
      for (const c of res.prefetchCandidates) prefetched.push(c.nodeId);
    }

    expect(prefetched).toEqual([]);
    expect(engine.committedText).toBe('Yes, please, cold water would be great.');
    expect(engine.inSpellMode).toBe(false);

    // Steer down into A-Z Spell lane below the complete card -> expands and enters spell mode
    const spellGate = p1.children?.find((c) => c.payload.kind === 'spell_gate');
    for (let i = 0; i < 180 && !engine.inSpellMode; i += 1) {
      const span = engine.rootY1 - engine.rootY0;
      const inP1 = engine.root.id === p1.id;
      const p1Y0 = inP1 ? engine.rootY0 : engine.rootY0 + p1.lo * span;
      const p1H = inP1 ? span : (p1.hi - p1.lo) * span;
      const spellMidY = Math.max(0.1, Math.min(0.95, p1Y0 + 0.9 * p1H));
      stepFlight(engine, {
        px: 0.9,
        py: spellMidY,
        active: true,
        dt: 1 / 60,
        commitX: 0.28,
        speedMultiplier: 1.0,
        nowMs: 3000 + i * 16,
      });
    }
    expect(spellGate?.children?.length ?? 0).toBeGreaterThan(20);
    expect(engine.inSpellMode).toBe(true);
  });

  it('assigns distinct colors to every pair of sibling/parent bars sharing a boundary', () => {
    const mk = (id: string, payload: ThoughtNode['payload']): ThoughtNode => ({
      id,
      payload,
      lo: 0,
      hi: 1,
      bornAt: 0,
      children: null,
      expandState: 'ready',
    });

    // (a) 5 identical-tone agree siblings under an agree parent (colorId 0) + spell_gate
    const agreeKids: ThoughtNode[] = [
      mk('1', { kind: 'phrase', text: 'One.', tone: 'agree' }),
      mk('2', { kind: 'phrase', text: 'Two.', tone: 'agree' }),
      mk('3', { kind: 'phrase', text: 'Three.', tone: 'agree' }),
      mk('4', { kind: 'phrase', text: 'Four.', tone: 'agree' }),
      mk('5', { kind: 'phrase', text: 'Five.', tone: 'agree' }),
      mk('sp', { kind: 'spell_gate' }),
    ];
    const agreeColors = assignSiblingColorIds(agreeKids, 0);
    for (let i = 0; i < agreeColors.length; i += 1) {
      expect(agreeColors[i]).not.toBe(0);
      if (i > 0) expect(agreeColors[i]).not.toBe(agreeColors[i - 1]);
    }

    // (b) intent + phrase nesting + (c) bottom phrase touching spell_gate
    const intentNode = mk('in', { kind: 'intent', tag: 'Yes', tone: 'ask' });
    const [intentColor] = assignSiblingColorIds([intentNode], -1);
    const phraseKids = buildPhraseNodes(
      [
        { text: 'First.', weight: 0.4, tone: 'ask' },
        { text: 'Second.', weight: 0.35, tone: 'ask' },
        { text: 'Third.', weight: 0.25, tone: 'neutral' },
      ],
      'ask',
      0,
      true,
    );
    const phraseColors = assignSiblingColorIds(phraseKids, intentColor ?? 1);
    for (let i = 0; i < phraseColors.length; i += 1) {
      expect(phraseColors[i]).not.toBe(intentColor);
      if (i > 0) expect(phraseColors[i]).not.toBe(phraseColors[i - 1]);
    }

    // (d) complete touching spell_gate
    const doneKids = buildCompletedChildren(0);
    const doneColors = assignSiblingColorIds(doneKids, 0);
    expect(doneColors[0]).not.toBe(doneColors[1]);

    // (e) all 27 char bars under a char parent (200)
    const charKids = buildSpellChildren('a', true, 0);
    const charColors = assignSiblingColorIds(charKids, 200);
    for (let i = 0; i < charColors.length; i += 1) {
      expect(charColors[i]).not.toBe(200);
      if (i > 0) expect(charColors[i]).not.toBe(charColors[i - 1]);
    }
  });

  it('keeps 1-block and 2-block continuations strictly right of commitX on arrival under a braked leaf', () => {
    const leafH = 0.68;

    const single = buildPhraseNodes(
      [{ text: 'Maybe I will grab some water.', weight: 1.0, tone: 'pivot' }],
      'pivot',
      0,
      true,
    );
    const singlePhrase = single.find((n) => n.payload.kind === 'phrase');
    const singleSpell = single.find((n) => n.payload.kind === 'spell_gate');
    expect(singlePhrase).toBeDefined();
    expect(singleSpell).toBeDefined();
    expect(singleSpell?.hi ?? 0).toBe(1);
    expect((singleSpell?.hi ?? 0) - (singleSpell?.lo ?? 0)).toBeCloseTo(0.28, 5);
    expect(boxLeftEdge(((singlePhrase?.hi ?? 0) - (singlePhrase?.lo ?? 0)) * leafH)).toBeGreaterThan(0.28);

    const pair = buildPhraseNodes(
      [
        { text: 'Want something casual or fancy?', weight: 0.9, tone: 'ask' },
        { text: 'Let me know the address.', weight: 0.1, tone: 'agree' },
      ],
      'ask',
      0,
      true,
    );
    for (const node of pair) {
      if (node.payload.kind === 'phrase') {
        expect(boxLeftEdge((node.hi - node.lo) * leafH)).toBeGreaterThan(0.28);
      }
    }
    const pairSpell = pair.find((n) => n.payload.kind === 'spell_gate');
    expect(pairSpell).toBeDefined();
  });
});
