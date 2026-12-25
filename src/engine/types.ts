export const MAX_CONTEXT_CHARS = 240;

export type ToneKey =
  | 'agree'
  | 'pivot'
  | 'ask'
  | 'decline'
  | 'playful'
  | 'neutral';

export type NodePayload =
  | { readonly kind: 'root' }
  | { readonly kind: 'intent'; readonly tag: string; readonly tone: ToneKey }
  | {
      readonly kind: 'phrase';
      readonly text: string;
      readonly tone: ToneKey;
      readonly endOfSentence?: boolean;
    }
  | { readonly kind: 'spell_gate' }
  | { readonly kind: 'char'; readonly ch: string }
  | { readonly kind: 'spell_exit' }
  | { readonly kind: 'complete' };

export type ExpandState = 'idle' | 'pending' | 'ready';

export interface ThoughtNode {
  readonly id: string;
  readonly payload: NodePayload;
  readonly lo: number;
  readonly hi: number;
  readonly bornAt: number;
  children: ThoughtNode[] | null;
  expandState: ExpandState;
}

export interface AncestorFrame {
  readonly node: ThoughtNode;
  readonly childIndex: number;
}

export interface FlightStats {
  readonly startedAtMs: number | null;
  readonly activeMs: number;
  readonly committedWords: number;
}

export interface EngineState {
  root: ThoughtNode;
  rootY0: number;
  rootY1: number;
  ancestors: AncestorFrame[];
  activePathIds: string[];
  committedText: string;
  inSpellMode: boolean;
  stats: FlightStats;
}

export interface PointerInput {
  readonly px: number;
  readonly py: number;
  readonly active: boolean;
  readonly dt: number;
  readonly commitX: number;
  readonly speedMultiplier: number;
  readonly maxZoomRate?: number;
  readonly nowMs: number;
}

export interface PrefetchCandidate {
  readonly nodeId: string;
  readonly fullText: string;
  readonly intentTag: string;
  readonly tone: ToneKey;
  readonly mode: 'continue' | 'root';
  readonly partialWord?: string;
}

export interface StepResult {
  readonly committedChanged: boolean;
  readonly waitingOnHorizon: boolean;
  readonly prefetchCandidates: PrefetchCandidate[];
}

export interface RawPhraseSpec {
  readonly text: string;
  readonly weight: number;
  readonly tone?: ToneKey;
  readonly endOfSentence?: boolean;
  readonly next?: readonly RawPhraseSpec[];
}

export interface RawIntentSpec {
  readonly tag: string;
  readonly tone: ToneKey;
  readonly weight: number;
  readonly phrases: readonly RawPhraseSpec[];
}

export interface ExpandRequest {
  readonly mode: 'root' | 'continue';
  readonly context: string;
  readonly typed: string;
  readonly intentTag?: string;
  readonly partialWord?: string;
}

export type ExpandSource = 'cerebras' | 'groq' | 'gemini' | 'fallback';

export type ExpandResponse =
  | {
      readonly mode: 'root';
      readonly intents: readonly RawIntentSpec[];
      readonly source: ExpandSource;
      readonly model: string;
      readonly latencyMs: number;
      readonly error?: string;
    }
  | {
      readonly mode: 'continue';
      readonly phrases: readonly RawPhraseSpec[];
      readonly complete?: boolean;
      readonly source: ExpandSource;
      readonly model: string;
      readonly latencyMs: number;
      readonly error?: string;
    };
