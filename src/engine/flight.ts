import { buildSpellChildren } from './layout';
import type {
  AncestorFrame,
  EngineState,
  NodePayload,
  PointerInput,
  PrefetchCandidate,
  StepResult,
  ThoughtNode,
  ToneKey,
} from './types';

// Generation-paced speed physics:
// - Typical #1 phrase occupies ~34% height -> ln(1 / 0.34) ≈ 1.08 nats per generation step.
// - Live Groq Qwen3.8-27B continuations measure ~170–320 ms (Dec 2026); Gemini fallback ~650 ms.
// - Ergonomic 1.0x cruise cap keeps text comfortably readable even at ultra-low latency,
//   while automatic throttling slows down smoothly if falling back to a slower model.
export const NATS_PER_LEVEL = 1.08;
export const DEFAULT_GEN_LATENCY_MS = 320;
export const THREE_MONTH_IMPROVEMENT_FACTOR = 0.65;
export const MIN_EFFECTIVE_LATENCY_MS = 220;
export const HARD_MAX_ZOOM_RATE = 2.85; // nats/sec ergonomic ceiling (~380ms/level max)
export const MIN_ZOOM_RATE_CAP = 0.48;
export const MAX_ZOOM_RATE = 1.85; // ergonomic 1.0x cruise cap for ultra-fast LPU generation

export const REVERSE_MULTIPLIER = 1.35;
export const STEER_GAIN = 1.75;
export const VERTICAL_PAN_RATE = 0.52;
export const DEADZONE_X = 0.024;
export const MAX_DT = 0.05;

// Thresholds for re-rooting, early prefetch, and the Frontier Brake
const REROOT_TOP_MARGIN = -0.35;
const REROOT_BOTTOM_MARGIN = 1.35;
const UNROOT_TOP_MARGIN = 0.03;
const UNROOT_BOTTOM_MARGIN = 0.97;
const SPELL_AUTO_EXPAND_HEIGHT = 0.04;
const LEAF_BRAKE_START_H = 0.48; // smoothly ease forward zoom when approaching an unexpanded AI leaf
const LEAF_BRAKE_MAX_H = 0.68; // hard horizon cap so newly arrived children ALWAYS appear visible & uncommitted

const NO_LEADING_SPACE_RE = /^[,.;:!?'"’)\]-]/;
const SENTENCE_END_RE = /[.!?]["'”’)]*$/;
const ABBREV_END_RE = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e)\.$/i;
const URL_PREFIX_RE = /^(?:https?:\/\/|www\.)/i;

function endsWithSentenceBoundary(text: string): boolean {
  const trimmed = text.trimEnd();
  return SENTENCE_END_RE.test(trimmed) && !ABBREV_END_RE.test(trimmed);
}

/**
 * Computes the maximum zoom rate (nats/sec) capped by observed answer generation latency
 * plus expected ~35% model latency improvements over the next 3 months.
 */
export function computeLatencyCappedMaxRate(
  observedLatencyMs: number,
  speedMultiplier = 1.0,
): number {
  const safeLatency = Number.isFinite(observedLatencyMs)
    ? Math.max(180, Math.min(4000, observedLatencyMs))
    : DEFAULT_GEN_LATENCY_MS;

  // Base 1.0x cruise rate sits at 85% of observed generation pace (capped at ergonomic MAX_ZOOM_RATE)
  const currentGenRate = NATS_PER_LEVEL / (safeLatency / 1000);
  const sustainableBase = Math.min(MAX_ZOOM_RATE, currentGenRate * 0.85);

  // Ceiling = observed generation speed + ~35% expected next-3-month latency improvement
  const futureHeadroomSec =
    Math.max(MIN_EFFECTIVE_LATENCY_MS, safeLatency * THREE_MONTH_IMPROVEMENT_FACTOR) / 1000;
  const ceiling = Math.min(HARD_MAX_ZOOM_RATE, NATS_PER_LEVEL / futureHeadroomSec);

  const clampedMult = Math.max(0.5, Math.min(1.5, speedMultiplier));
  const requested = sustainableBase * clampedMult;
  return Math.max(MIN_ZOOM_RATE_CAP, Math.min(ceiling, requested));
}

/**
 * Pure fold over committed nodes to build exact output text — single source of truth.
 */
export function composeTextFromNodes(nodes: readonly ThoughtNode[]): string {
  let out = '';
  let insideSpellRun = false;
  let justExitedSpell = false;

  for (const node of nodes) {
    const p: NodePayload = node.payload;
    switch (p.kind) {
      case 'root':
      case 'intent':
      case 'complete':
        insideSpellRun = false;
        justExitedSpell = false;
        break;
      case 'spell_gate':
        if (out.length > 0 && !out.endsWith(' ')) {
          out += ' ';
        }
        insideSpellRun = true;
        justExitedSpell = false;
        break;
      case 'spell_exit':
        insideSpellRun = false;
        justExitedSpell = true;
        break;
      case 'char':
        out += p.ch;
        insideSpellRun = true;
        justExitedSpell = false;
        break;
      case 'phrase': {
        const piece = p.text.trim();
        if (piece.length === 0) break;
        const capitalizeSentenceStart = (text: string): string =>
          !NO_LEADING_SPACE_RE.test(text) &&
          !URL_PREFIX_RE.test(text) &&
          endsWithSentenceBoundary(out) &&
          /^[a-z]/.test(text)
            ? (text[0] ?? '').toUpperCase() + text.slice(1)
            : text;

        if (out.length === 0) {
          out = piece;
        } else if (justExitedSpell && !out.endsWith(' ')) {
          const match = /([A-Za-z0-9'’-]+)$/.exec(out);
          const trailing = match?.[1] ?? '';
          if (
            trailing.length >= 1 &&
            trailing !== 'I' &&
            trailing !== 'a' &&
            piece.toLowerCase().startsWith(trailing.toLowerCase())
          ) {
            const firstChar = piece[0] ?? '';
            const mergedPiece =
              /[a-z]/.test(trailing[0] ?? '') && /^[A-Z][a-z]/.test(piece)
                ? firstChar.toLowerCase() + piece.slice(1)
                : piece;
            out = out.slice(0, out.length - trailing.length) + mergedPiece;
          } else if (NO_LEADING_SPACE_RE.test(piece)) {
            out += piece;
          } else {
            out += ` ${capitalizeSentenceStart(piece)}`;
          }
        } else if (out.endsWith(' ') || NO_LEADING_SPACE_RE.test(piece)) {
          out += capitalizeSentenceStart(piece);
        } else {
          out += ` ${capitalizeSentenceStart(piece)}`;
        }
        insideSpellRun = false;
        justExitedSpell = false;
        break;
      }
      default: {
        const _exhaustive: never = p;
        return _exhaustive;
      }
    }
  }

  return insideSpellRun ? out : out.trimEnd();
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  return trimmed.split(/\s+/).length;
}

export function boxLeftEdge(height: number): number {
  if (height <= 0) return 1;
  // Sub-linear concave curve gives phrase boxes wide reading room while keeping
  // zoomed-out intents strictly right of the commit crosshair (e.g. h=0.425 -> x=0.378 > 0.28).
  const span = Math.pow(height, 0.6) * 1.04;
  return 1 - Math.min(1.85, span);
}

export function createEngine(initialRoot: ThoughtNode): EngineState {
  return {
    root: initialRoot,
    rootY0: 0,
    rootY1: 1,
    ancestors: [],
    activePathIds: [initialRoot.id],
    committedText: '',
    inSpellMode: false,
    stats: {
      startedAtMs: null,
      activeMs: 0,
      committedWords: 0,
    },
  };
}

function findDeepestAlongY(
  root: ThoughtNode,
  rootY0: number,
  rootY1: number,
  targetY: number,
): { node: ThoughtNode; y0: number; y1: number } {
  let curr = root;
  let y0 = rootY0;
  let y1 = rootY1;

  while (curr.children && curr.children.length > 0) {
    const span = y1 - y0;
    let matched: ThoughtNode | null = null;
    let my0 = y0;
    let my1 = y1;

    for (const child of curr.children) {
      const cy0 = y0 + child.lo * span;
      const cy1 = y0 + child.hi * span;
      if (cy0 <= targetY && targetY <= cy1) {
        matched = child;
        my0 = cy0;
        my1 = cy1;
        break;
      }
    }
    if (!matched) break;
    curr = matched;
    y0 = my0;
    y1 = my1;
  }

  return { node: curr, y0, y1 };
}

function findCommittedDescendants(
  root: ThoughtNode,
  rootY0: number,
  rootY1: number,
  commitX: number,
): ThoughtNode[] {
  const chain: ThoughtNode[] = [root];
  let curr = root;
  let y0 = rootY0;
  let y1 = rootY1;
  const cy = 0.5;

  while (curr.children && curr.children.length > 0) {
    const span = y1 - y0;
    let matched: ThoughtNode | null = null;
    let my0 = y0;
    let my1 = y1;

    for (const child of curr.children) {
      const cy0 = y0 + child.lo * span;
      const cy1 = y0 + child.hi * span;
      if (cy0 <= cy && cy <= cy1) {
        const left = boxLeftEdge(cy1 - cy0);
        if (left <= commitX) {
          matched = child;
          my0 = cy0;
          my1 = cy1;
        }
        break;
      }
    }

    if (!matched) break;
    chain.push(matched);
    curr = matched;
    y0 = my0;
    y1 = my1;
  }

  return chain;
}

function collectCommittedNodes(state: EngineState, commitX: number): ThoughtNode[] {
  const ancestorNodes = state.ancestors.map((a) => a.node);
  const activeChain = findCommittedDescendants(
    state.root,
    state.rootY0,
    state.rootY1,
    commitX,
  );
  return [...ancestorNodes, ...activeChain];
}

function isSpellNode(payload: NodePayload): boolean {
  return payload.kind === 'spell_gate' || payload.kind === 'char';
}

function isAsyncSemanticLeaf(node: ThoughtNode): boolean {
  return (
    node.children === null &&
    (node.payload.kind === 'phrase' || node.payload.kind === 'spell_exit')
  );
}

/**
 * Re-roots downward ONLY onto already-expanded children that completely cover the viewport
 * (never onto an unexpanded leaf), and un-roots upward cleanly when rewinding.
 */
function maintainRootBounds(state: EngineState, commitX: number): void {
  // Re-root downward
  let guard = 0;
  while (guard < 8 && state.root.children && state.root.children.length > 0) {
    guard += 1;
    const span = state.rootY1 - state.rootY0;
    let chosenIdx = -1;
    let cy0 = 0;
    let cy1 = 0;

    for (let i = 0; i < state.root.children.length; i += 1) {
      const child = state.root.children[i];
      if (!child || child.children === null || child.children.length === 0) continue;
      const top = state.rootY0 + child.lo * span;
      const bot = state.rootY0 + child.hi * span;
      if (
        top <= REROOT_TOP_MARGIN &&
        bot >= REROOT_BOTTOM_MARGIN &&
        boxLeftEdge(bot - top) <= commitX * 0.4
      ) {
        chosenIdx = i;
        cy0 = top;
        cy1 = bot;
        break;
      }
    }

    if (chosenIdx === -1) break;
    const chosen = state.root.children[chosenIdx];
    if (!chosen) break;

    state.ancestors.push({ node: state.root, childIndex: chosenIdx });
    state.root = chosen;
    state.rootY0 = cy0;
    state.rootY1 = cy1;
  }

  // Un-root upward when rewinding left
  guard = 0;
  while (
    guard < 8 &&
    state.ancestors.length > 0 &&
    state.rootY0 > UNROOT_TOP_MARGIN &&
    state.rootY1 < UNROOT_BOTTOM_MARGIN
  ) {
    guard += 1;
    const frame: AncestorFrame | undefined = state.ancestors.pop();
    if (!frame) break;
    const child = frame.node.children?.[frame.childIndex];
    if (!child) break;
    const width = child.hi - child.lo;
    if (width <= 1e-9) break;

    const parentH = (state.rootY1 - state.rootY0) / width;
    const parentY0 = state.rootY0 - child.lo * parentH;
    state.root = frame.node;
    state.rootY0 = parentY0;
    state.rootY1 = parentY0 + parentH;
  }
}

function lastCharacterOf(text: string): string {
  if (text.length === 0) return ' ';
  return text[text.length - 1] ?? ' ';
}

const CENTER_PREFETCH_MIN_H = 0.12;
const STEER_PREFETCH_MIN_H = 0.16;
const STEER_SPELL_EXIT_MIN_H = 0.08;
const MAX_CONCURRENT_PREFETCH = 2;

/**
 * Walks visible nodes to auto-expand local Spell A-Z character boxes synchronously (0ms)
 * and count how many async semantic leaves are currently pending. Zero API calls.
 */
function expandLocalSpellNodes(
  node: ThoughtNode,
  y0: number,
  y1: number,
  prefixNodes: ThoughtNode[],
  nowMs: number,
  depth: number,
): number {
  if (depth > 8 || y1 < -0.25 || y0 > 1.25) return 0;
  const h = y1 - y0;
  if (h < 0.012) return 0;

  const p = node.payload;
  if (node.children === null && h >= SPELL_AUTO_EXPAND_HEIGHT) {
    if (p.kind === 'spell_gate') {
      const textSoFar = composeTextFromNodes(prefixNodes);
      node.children = buildSpellChildren(lastCharacterOf(textSoFar), false, nowMs);
      node.expandState = 'ready';
    } else if (p.kind === 'char') {
      node.children = buildSpellChildren(p.ch, true, nowMs);
      node.expandState = 'ready';
    }
  }

  let pendingCount = node.children === null && node.expandState === 'pending' && isAsyncSemanticLeaf(node) ? 1 : 0;
  if (!node.children) return pendingCount;

  const nextPrefix = [...prefixNodes, node];
  for (const child of node.children) {
    const cy0 = y0 + child.lo * h;
    const cy1 = y0 + child.hi * h;
    pendingCount += expandLocalSpellNodes(child, cy0, cy1, nextPrefix, nowMs, depth + 1);
  }
  return pendingCount;
}

interface TrajectoryTarget {
  readonly node: ThoughtNode;
  readonly y0: number;
  readonly y1: number;
  readonly fullText: string;
  readonly intentTag: string;
  readonly tone: ToneKey;
  readonly partialWord?: string;
}

/**
 * Walks straight down targetY from state.root to the deepest node spanning targetY (O(depth)).
 * Computes the complete accumulated text (including all re-rooted ancestors) and active tone/intent.
 */
function findDeepestWithPrefixAlongY(
  root: ThoughtNode,
  rootY0: number,
  rootY1: number,
  ancestorNodes: readonly ThoughtNode[],
  baseTone: ToneKey,
  baseIntent: string,
  targetY: number,
): TrajectoryTarget {
  let curr = root;
  let y0 = rootY0;
  let y1 = rootY1;
  let tone = baseTone;
  let intent = baseIntent;
  const pathNodes: ThoughtNode[] = [...ancestorNodes, curr];

  if (curr.payload.kind === 'intent') {
    tone = curr.payload.tone;
    intent = curr.payload.tag;
  } else if (curr.payload.kind === 'phrase') {
    tone = curr.payload.tone;
  }

  while (curr.children && curr.children.length > 0) {
    const span = y1 - y0;
    let matched: ThoughtNode | null = null;
    let my0 = y0;
    let my1 = y1;

    for (const child of curr.children) {
      const cy0 = y0 + child.lo * span;
      const cy1 = y0 + child.hi * span;
      if (cy0 <= targetY && targetY <= cy1) {
        matched = child;
        my0 = cy0;
        my1 = cy1;
        break;
      }
    }
    if (!matched) break;
    curr = matched;
    y0 = my0;
    y1 = my1;
    pathNodes.push(curr);
    if (curr.payload.kind === 'intent') {
      tone = curr.payload.tone;
      intent = curr.payload.tag;
    } else if (curr.payload.kind === 'phrase') {
      tone = curr.payload.tone;
    }
  }

  let partialWord: string | undefined;
  if (curr.payload.kind === 'spell_exit') {
    const beforeExit = pathNodes.slice(0, -1);
    const prev = beforeExit[beforeExit.length - 1];
    if (prev?.payload.kind === 'char' && prev.payload.ch !== ' ') {
      const rawBeforeExit = composeTextFromNodes(beforeExit);
      const m = /([A-Za-z0-9'’-]+)$/.exec(rawBeforeExit);
      partialWord = m?.[1];
      if (partialWord) {
        intent = '';
      }
    }
  }

  return {
    node: curr,
    y0,
    y1,
    fullText: composeTextFromNodes(pathNodes),
    intentTag: intent,
    tone,
    ...(partialWord ? { partialWord } : {}),
  };
}

export function stepFlight(state: EngineState, input: PointerInput): StepResult {
  const dt = Math.max(0, Math.min(MAX_DT, input.dt));
  const cy = 0.5;
  let waitingOnHorizon = false;

  const effectiveMaxRate = Math.min(
    HARD_MAX_ZOOM_RATE,
    Math.max(
      MIN_ZOOM_RATE_CAP,
      input.maxZoomRate ?? MAX_ZOOM_RATE * input.speedMultiplier,
    ),
  );

  if (input.active && dt > 0) {
    const dx = input.px - input.commitX;
    const dy = input.py - cy;

    let rate = 0;
    let doneBrakeFactor = 1;
    if (dx > DEADZONE_X) {
      const norm = Math.min(1, (dx - DEADZONE_X) / Math.max(0.1, 1 - input.commitX - DEADZONE_X));
      const shaped = Math.pow(norm, 1.25);
      rate = effectiveMaxRate * shaped;
    } else if (dx < -DEADZONE_X) {
      const norm = Math.min(1, (-dx - DEADZONE_X) / Math.max(0.1, input.commitX - DEADZONE_X));
      const shaped = Math.pow(norm, 1.15);
      rate = -effectiveMaxRate * REVERSE_MULTIPLIER * shaped;
    }

    // Frontier Brake: never allow zooming past an unexpanded AI leaf into a blank wall.
    // Smoothly eases forward rate to 0 at LEAF_BRAKE_MAX_H so when Gemini returns children,
    // all new phrases appear clearly to the right of the commit line (zero phantom commits).
    if (rate > 0) {
      const centerLeaf = findDeepestAlongY(state.root, state.rootY0, state.rootY1, cy);
      const steerLeaf = findDeepestAlongY(state.root, state.rootY0, state.rootY1, input.py);
      let brakeH = 0;
      if (isAsyncSemanticLeaf(centerLeaf.node)) {
        brakeH = Math.max(brakeH, centerLeaf.y1 - centerLeaf.y0);
      }
      if (isAsyncSemanticLeaf(steerLeaf.node)) {
        brakeH = Math.max(brakeH, steerLeaf.y1 - steerLeaf.y0);
      }
      if (brakeH >= LEAF_BRAKE_START_H) {
        waitingOnHorizon = true;
        const remaining = Math.max(
          0,
          (LEAF_BRAKE_MAX_H - brakeH) / (LEAF_BRAKE_MAX_H - LEAF_BRAKE_START_H),
        );
        rate *= remaining * remaining;
      }

      // Soft end-stop when steering into a completed response card so holding right
      // never pushes blindly past the finish, while steering down into A-Z Spell stays smooth.
      if (steerLeaf.node.payload.kind === 'complete') {
        const doneH = Math.max(
          steerLeaf.y1 - steerLeaf.y0,
          centerLeaf.node.payload.kind === 'complete' ? centerLeaf.y1 - centerLeaf.y0 : 0,
        );
        const doneBrakeStart = 0.34;
        const doneBrakeMax = 0.52;
        if (doneH >= doneBrakeStart) {
          const remaining = Math.max(
            0,
            (doneBrakeMax - doneH) / (doneBrakeMax - doneBrakeStart),
          );
          doneBrakeFactor = remaining * remaining;
          rate *= doneBrakeFactor;
        }
      }
    }

    // Clamp zoom-out at the very start of the tree so the root never collapses into a dot
    if (rate < 0 && state.ancestors.length === 0 && state.rootY1 - state.rootY0 <= 1.001) {
      rate = 0;
      state.rootY0 = 0;
      state.rootY1 = 1;
    }

    const vPan =
      Math.abs(dy) > 0.015
        ? dy * VERTICAL_PAN_RATE * Math.min(1.3, input.speedMultiplier) * doneBrakeFactor
        : 0;

    if (Math.abs(rate) > 1e-6) {
      const mult = Math.exp(rate * dt);
      const baseAnchor = rate > 0 ? cy + STEER_GAIN * dy : cy;
      const effectiveAnchor = baseAnchor + vPan / rate;
      state.rootY0 = effectiveAnchor + mult * (state.rootY0 - effectiveAnchor);
      state.rootY1 = effectiveAnchor + mult * (state.rootY1 - effectiveAnchor);
    } else if (vPan !== 0 && (state.ancestors.length > 0 || state.rootY1 - state.rootY0 > 1.001)) {
      const shift = -vPan * dt;
      state.rootY0 += shift;
      state.rootY1 += shift;
    }

    // Soft guard: prevent panning completely off the top or bottom of the root when at depth 0
    if (state.ancestors.length === 0) {
      if (state.rootY0 > 0.45) {
        const diff = state.rootY0 - 0.45;
        state.rootY0 -= diff;
        state.rootY1 -= diff;
      }
      if (state.rootY1 < 0.55) {
        const diff = 0.55 - state.rootY1;
        state.rootY0 += diff;
        state.rootY1 += diff;
      }
    }

    maintainRootBounds(state, input.commitX);

    if (state.stats.startedAtMs === null && rate > 0.05) {
      state.stats = { ...state.stats, startedAtMs: input.nowMs };
    }
    if (Math.abs(rate) > 0.02) {
      state.stats = { ...state.stats, activeMs: state.stats.activeMs + dt * 1000 };
    }
  }

  const committedNodes = collectCommittedNodes(state, input.commitX);
  const newText = composeTextFromNodes(committedNodes);
  const committedChanged = newText !== state.committedText;
  state.committedText = newText;
  state.activePathIds = committedNodes.map((n) => n.id);
  const deepest = committedNodes[committedNodes.length - 1];
  state.inSpellMode = deepest ? isSpellNode(deepest.payload) : false;

  const words = countWords(newText);
  if (words !== state.stats.committedWords) {
    state.stats = { ...state.stats, committedWords: words };
  }

  const ancestorNodes = state.ancestors.map((a) => a.node);
  let baseTone: ToneKey = 'neutral';
  let baseIntent = '';
  for (const a of ancestorNodes) {
    if (a.payload.kind === 'intent') {
      baseTone = a.payload.tone;
      baseIntent = a.payload.tag;
    } else if (a.payload.kind === 'phrase') {
      baseTone = a.payload.tone;
    }
  }

  const pendingCount = expandLocalSpellNodes(
    state.root,
    state.rootY0,
    state.rootY1,
    ancestorNodes,
    input.nowMs,
    0,
  );

  const prefetchCandidates: PrefetchCandidate[] = [];
  const centerTarget = findDeepestWithPrefixAlongY(
    state.root,
    state.rootY0,
    state.rootY1,
    ancestorNodes,
    baseTone,
    baseIntent,
    cy,
  );
  const centerH = centerTarget.y1 - centerTarget.y0;
  const centerMinH =
    input.active && centerTarget.node.payload.kind === 'spell_exit'
      ? STEER_SPELL_EXIT_MIN_H
      : CENTER_PREFETCH_MIN_H;
  if (
    isAsyncSemanticLeaf(centerTarget.node) &&
    centerTarget.node.expandState === 'idle' &&
    centerH >= centerMinH &&
    (input.active || state.ancestors.length === 0 || centerH >= 0.36)
  ) {
    centerTarget.node.expandState = 'pending';
    prefetchCandidates.push({
      nodeId: centerTarget.node.id,
      fullText: centerTarget.fullText,
      intentTag: centerTarget.intentTag,
      tone: centerTarget.tone,
      mode: 'continue',
      ...(centerTarget.partialWord ? { partialWord: centerTarget.partialWord } : {}),
    });
  }

  if (
    input.active &&
    input.px - input.commitX > DEADZONE_X &&
    pendingCount + prefetchCandidates.length < MAX_CONCURRENT_PREFETCH
  ) {
    const steerTarget = findDeepestWithPrefixAlongY(
      state.root,
      state.rootY0,
      state.rootY1,
      ancestorNodes,
      baseTone,
      baseIntent,
      input.py,
    );
    const steerH = steerTarget.y1 - steerTarget.y0;
    const steerMinH =
      steerTarget.node.payload.kind === 'spell_exit'
        ? STEER_SPELL_EXIT_MIN_H
        : STEER_PREFETCH_MIN_H;
    if (
      steerTarget.node.id !== centerTarget.node.id &&
      isAsyncSemanticLeaf(steerTarget.node) &&
      steerTarget.node.expandState === 'idle' &&
      steerH >= steerMinH
    ) {
      steerTarget.node.expandState = 'pending';
      prefetchCandidates.push({
        nodeId: steerTarget.node.id,
        fullText: steerTarget.fullText,
        intentTag: steerTarget.intentTag,
        tone: steerTarget.tone,
        mode: 'continue',
        ...(steerTarget.partialWord ? { partialWord: steerTarget.partialWord } : {}),
      });
    }
  }

  return { committedChanged, waitingOnHorizon, prefetchCandidates };
}

function findNodeById(node: ThoughtNode, id: string): ThoughtNode | null {
  if (node.id === id) return node;
  if (!node.children) return null;
  for (const child of node.children) {
    const found = findNodeById(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * Spatial Stability Iron Law: attaches children ONLY to an unexpanded leaf node.
 * Searches current root AND ancestors so a node is never orphaned during rewind/re-root.
 */
export function attachChildren(
  state: EngineState,
  nodeId: string,
  children: ThoughtNode[],
): boolean {
  let target = findNodeById(state.root, nodeId);
  if (!target && state.ancestors.length > 0) {
    const topAncestor = state.ancestors[0]?.node;
    if (topAncestor) {
      target = findNodeById(topAncestor, nodeId);
    }
  }
  if (!target) return false;
  if (target.children !== null) return false;
  target.children = children;
  target.expandState = 'ready';
  return true;
}

/**
 * Resets a failed/stalled pending node back to idle so it can be retried cleanly.
 */
export function resetPendingNode(state: EngineState, nodeId: string): void {
  let target = findNodeById(state.root, nodeId);
  if (!target && state.ancestors.length > 0) {
    const topAncestor = state.ancestors[0]?.node;
    if (topAncestor) {
      target = findNodeById(topAncestor, nodeId);
    }
  }
  if (target && target.children === null && target.expandState === 'pending') {
    target.expandState = 'idle';
  }
}

/**
 * One-tap rewind: smoothly steps back to the parent of the deepest committed node.
 */
export function undoLastCommit(state: EngineState, commitX: number): boolean {
  const activeChain = findCommittedDescendants(
    state.root,
    state.rootY0,
    state.rootY1,
    commitX,
  );

  if (activeChain.length > 1) {
    state.rootY0 = 0.5 + (state.rootY0 - 0.5) * 0.42;
    state.rootY1 = 0.5 + (state.rootY1 - 0.5) * 0.42;
    if (state.ancestors.length === 0 && state.rootY1 - state.rootY0 < 1) {
      state.rootY0 = 0;
      state.rootY1 = 1;
    }
    maintainRootBounds(state, commitX);
    const updated = collectCommittedNodes(state, commitX);
    state.committedText = composeTextFromNodes(updated);
    state.activePathIds = updated.map((n) => n.id);
    state.stats = { ...state.stats, committedWords: countWords(state.committedText) };
    return true;
  }

  if (state.ancestors.length > 0) {
    const frame = state.ancestors.pop();
    if (!frame) return false;
    state.root = frame.node;
    state.rootY0 = 0;
    state.rootY1 = 1;
    const updated = collectCommittedNodes(state, commitX);
    state.committedText = composeTextFromNodes(updated);
    state.activePathIds = updated.map((n) => n.id);
    state.stats = { ...state.stats, committedWords: countWords(state.committedText) };
    return true;
  }

  return false;
}
