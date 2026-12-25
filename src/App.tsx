import {
  Check,
  ChevronDown,
  CircleHelp,
  Copy,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { QuickTour } from './components/QuickTour';
import { TOUR_STORAGE_KEY } from './components/tourSteps';
import {
  attachChildren,
  computeLatencyCappedMaxRate,
  createEngine,
  DEFAULT_GEN_LATENCY_MS,
  resetPendingNode,
  stepFlight,
  undoLastCommit,
} from './engine/flight';
import { buildCompletedChildren, buildPhraseNodes, buildRootFromIntents } from './engine/layout';
import { CONTEXT_PRESETS } from './engine/presets';
import { renderFlightCanvas } from './engine/renderer';
import { MAX_CONTEXT_CHARS, type EngineState, type PrefetchCandidate, type RawIntentSpec } from './engine/types';
import { ThoughtExpander, type ExpanderStatus } from './services/expander';

type ActivePopover = 'none' | 'context' | 'settings';

function getDefaultPreset() {
  const first = CONTEXT_PRESETS[0];
  if (!first) {
    throw new Error('At least one starter preset is required');
  }
  return first;
}

const DEFAULT_PRESET = getDefaultPreset();

function getCommitX(viewportWidth: number): number {
  return viewportWidth < 640 ? 0.22 : 0.28;
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const outputScrollRef = useRef<HTMLDivElement | null>(null);

  const [expander] = useState<ThoughtExpander>(() => new ThoughtExpander());

  const engineRef = useRef<EngineState>(
    createEngine(buildRootFromIntents(DEFAULT_PRESET.intents, 0)),
  );
  const activeRootIntentsRef = useRef<readonly RawIntentSpec[]>(DEFAULT_PRESET.intents);
  const isRebuildingRootRef = useRef<boolean>(false);
  const contextRef = useRef<string>(DEFAULT_PRESET.context);
  const rootRequestSeqRef = useRef<number>(0);

  const [presetId, setPresetId] = useState<string>(DEFAULT_PRESET.id);
  const [contextText, setContextText] = useState<string>(DEFAULT_PRESET.context);
  const [draftContext, setDraftContext] = useState<string>(DEFAULT_PRESET.context);
  const [committedText, setCommittedText] = useState<string>('');
  const [inSpellMode, setInSpellMode] = useState<boolean>(false);
  const [wpm, setWpm] = useState<number>(0);
  const [wordCount, setWordCount] = useState<number>(0);
  const [copied, setCopied] = useState<boolean>(false);
  const [popover, setPopover] = useState<ActivePopover>('none');
  const [tourOpen, setTourOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TOUR_STORAGE_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(1.0);
  const [thumbOffsetEnabled, setThumbOffsetEnabled] = useState<boolean>(true);
  const [isRebuildingRoot, setIsRebuildingRoot] = useState<boolean>(false);
  const [rootError, setRootError] = useState<string | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState<string>(() =>
    expander.getClientApiKey(),
  );
  const [status, setStatus] = useState<ExpanderStatus>({
    source: 'fallback',
    model: 'local-demo',
    latencyMs: null,
    emaLatencyMs: DEFAULT_GEN_LATENCY_MS,
    hasServerKey: false,
    inFlight: 0,
    lastError: null,
  });

  // Mutable animation/input refs — kept outside React state for rock-solid 60/120 FPS
  const sizeRef = useRef<{ w: number; h: number }>({ w: 800, h: 520 });
  const speedRef = useRef<number>(speedMultiplier);
  const emaLatencyRef = useRef<number>(DEFAULT_GEN_LATENCY_MS);
  const thumbOffsetRef = useRef<boolean>(thumbOffsetEnabled);
  const pointerRef = useRef<{
    active: boolean;
    cruise: boolean;
    isTouch: boolean;
    steerX: number;
    steerY: number;
    rawTouchX: number | null;
    rawTouchY: number | null;
    downAt: number;
    downX: number;
    downY: number;
    hasFlownOnce: boolean;
  }>({
    active: false,
    cruise: false,
    isTouch: false,
    steerX: 0.5,
    steerY: 0.5,
    rawTouchX: null,
    rawTouchY: null,
    downAt: 0,
    downX: 0,
    downY: 0,
    hasFlownOnce: false,
  });

  useEffect(() => {
    speedRef.current = speedMultiplier;
  }, [speedMultiplier]);

  useEffect(() => {
    emaLatencyRef.current = status.emaLatencyMs;
  }, [status.emaLatencyMs]);

  useEffect(() => {
    thumbOffsetRef.current = thumbOffsetEnabled;
  }, [thumbOffsetEnabled]);

  useEffect(() => {
    const unsub = expander.subscribe(setStatus);
    void expander.probeServer();
    return unsub;
  }, [expander]);

  // Keep output ribbon scrolled to newest committed words, and left-aligned when empty
  useEffect(() => {
    const el = outputScrollRef.current;
    if (!el) return;
    el.scrollLeft = committedText.length > 0 ? el.scrollWidth : 0;
  }, [committedText]);

  const dispatchPrefetches = useCallback(
    (candidates: readonly PrefetchCandidate[]) => {
      if (candidates.length === 0) return;
      const currentCtx = contextRef.current;

      for (const c of candidates) {
        void expander
          .expandContinue(currentCtx, c.fullText, c.intentTag, c.tone, c.partialWord)
          .then(({ phrases, complete }) => {
            if (complete) {
              attachChildren(engineRef.current, c.nodeId, buildCompletedChildren(performance.now()));
              return;
            }
            if (phrases.length === 0) {
              resetPendingNode(engineRef.current, c.nodeId);
              return;
            }
            const children = buildPhraseNodes(phrases, c.tone, performance.now(), true);
            attachChildren(engineRef.current, c.nodeId, children);
          })
          .catch(() => {
            resetPendingNode(engineRef.current, c.nodeId);
          });
      }
    },
    [expander],
  );

  const resetWithIntents = useCallback(
    (newContext: string, newPresetId: string, useLiveFetch: boolean) => {
      rootRequestSeqRef.current += 1;
      const reqSeq = rootRequestSeqRef.current;

      contextRef.current = newContext;
      setContextText(newContext);
      setDraftContext(newContext);
      setPresetId(newPresetId);
      setCommittedText('');
      setWordCount(0);
      setWpm(0);
      setInSpellMode(false);
      setRootError(null);
      pointerRef.current.active = false;
      pointerRef.current.cruise = false;

      const matched = CONTEXT_PRESETS.find((p) => p.id === newPresetId);

      if (!useLiveFetch) {
        const intents = matched ? matched.intents : activeRootIntentsRef.current;
        activeRootIntentsRef.current = intents;
        engineRef.current = createEngine(buildRootFromIntents(intents, performance.now()));
        isRebuildingRootRef.current = false;
        setIsRebuildingRoot(false);
        return;
      }

      const cached = expander.getCachedRoot(newContext);
      if (cached && cached.length > 0) {
        activeRootIntentsRef.current = cached;
        engineRef.current = createEngine(buildRootFromIntents(cached, performance.now()));
        isRebuildingRootRef.current = false;
        setIsRebuildingRoot(false);
        return;
      }

      // Install a clean empty root while Gemini builds the custom intent lanes
      // so stale options never flash or accidentally swallow the incoming tree.
      engineRef.current = createEngine({
        id: 'loading_root',
        payload: { kind: 'root' },
        lo: 0,
        hi: 1,
        bornAt: performance.now(),
        children: [],
        expandState: 'pending',
      });
      isRebuildingRootRef.current = true;
      setIsRebuildingRoot(true);

      void expander
        .expandRoot(newContext)
        .then((intents) => {
          if (rootRequestSeqRef.current !== reqSeq) return;
          if (intents && intents.length > 0) {
            activeRootIntentsRef.current = intents;
            engineRef.current = createEngine(buildRootFromIntents(intents, performance.now()));
          } else {
            const fallbackIntents = matched?.intents ?? CONTEXT_PRESETS[3]?.intents ?? [];
            activeRootIntentsRef.current = fallbackIntents;
            engineRef.current = createEngine(buildRootFromIntents(fallbackIntents, performance.now()));
            setRootError('Could not load custom thoughts — using open canvas.');
          }
        })
        .catch(() => {
          if (rootRequestSeqRef.current !== reqSeq) return;
          const fallbackIntents = matched?.intents ?? CONTEXT_PRESETS[3]?.intents ?? [];
          activeRootIntentsRef.current = fallbackIntents;
          engineRef.current = createEngine(buildRootFromIntents(fallbackIntents, performance.now()));
          setRootError('Could not load custom thoughts — using open canvas.');
        })
        .finally(() => {
          if (rootRequestSeqRef.current === reqSeq) {
            isRebuildingRootRef.current = false;
            setIsRebuildingRoot(false);
          }
        });
    },
    [expander],
  );

  // Canvas resize observer for razor-sharp HiDPI rendering with zero layout shift
  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;

    const resize = () => {
      const rect = stage.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      sizeRef.current = { w, h };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  // Main 60/120 FPS animation loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastHudSync = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      const { w, h } = sizeRef.current;
      const commitX = getCommitX(w);
      const ptr = pointerRef.current;
      const engine = engineRef.current;

      const maxZoomRate = computeLatencyCappedMaxRate(
        emaLatencyRef.current,
        speedRef.current,
      );

      const step = stepFlight(engine, {
        px: ptr.steerX,
        py: ptr.steerY,
        active: ptr.active,
        dt,
        commitX,
        speedMultiplier: speedRef.current,
        maxZoomRate,
        nowMs: now,
      });

      if (step.prefetchCandidates.length > 0) {
        dispatchPrefetches(step.prefetchCandidates);
      }

      if (step.committedChanged) {
        setCommittedText(engine.committedText);
        setWordCount(engine.stats.committedWords);
        setInSpellMode(engine.inSpellMode);
      }

      if (now - lastHudSync > 250) {
        lastHudSync = now;
        const mins = engine.stats.activeMs / 60000;
        const nextWpm =
          mins > 0.015 && engine.stats.committedWords > 0
            ? Math.min(240, Math.round(engine.stats.committedWords / mins))
            : 0;
        setWpm(nextWpm);
        setInSpellMode(engine.inSpellMode);
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        renderFlightCanvas(ctx, engine, {
          width: w,
          height: h,
          commitX,
          steerX: ptr.steerX,
          steerY: ptr.steerY,
          rawTouchX: ptr.rawTouchX,
          rawTouchY: ptr.rawTouchY,
          active: ptr.active,
          isTouch: ptr.isTouch,
          isCompact: w < 640,
          nowMs: now,
          showHint: engine.committedText.length === 0 && !isRebuildingRootRef.current,
        });
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [dispatchPrefetches]);

  const closeTour = useCallback(() => {
    setTourOpen(false);
    try {
      window.localStorage.setItem(TOUR_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const openTour = useCallback(() => {
    pointerRef.current.active = false;
    pointerRef.current.cruise = false;
    setPopover('none');
    setTourOpen(true);
  }, []);

  // Keyboard shortcuts: Space pauses/resumes flight, Escape closes popovers or pauses
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tourOpen) return;

      const target = e.target as HTMLElement | null;
      const isEditing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (e.key === 'Escape') {
        if (popover !== 'none') {
          setPopover('none');
        } else {
          pointerRef.current.active = false;
          pointerRef.current.cruise = false;
        }
        return;
      }

      if (isEditing) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (isRebuildingRootRef.current) return;
        const next = !pointerRef.current.active;
        pointerRef.current.active = next;
        pointerRef.current.cruise = next;
        if (next) pointerRef.current.hasFlownOnce = true;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [popover, tourOpen]);

  const updatePointerCoords = useCallback(
    (clientX: number, clientY: number, isTouch: boolean) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;

      // On touchscreens, shift steering target cleanly left+up from the thumb so fingers never hide text
      const applyOffset = isTouch && thumbOffsetRef.current;
      const effX = applyOffset ? localX - 68 : localX;
      const effY = applyOffset ? localY - 26 : localY;

      pointerRef.current.steerX = Math.max(0.01, Math.min(0.99, effX / Math.max(1, rect.width)));
      pointerRef.current.steerY = Math.max(0.02, Math.min(0.98, effY / Math.max(1, rect.height)));
      pointerRef.current.rawTouchX = isTouch ? localX : null;
      pointerRef.current.rawTouchY = isTouch ? localY : null;
    },
    [],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tourOpen) return;
    if (popover !== 'none') {
      setPopover('none');
      return;
    }
    if (isRebuildingRootRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const isTouch = e.pointerType === 'touch';
    const ptr = pointerRef.current;
    ptr.isTouch = isTouch;
    ptr.downAt = performance.now();
    ptr.downX = e.clientX;
    ptr.downY = e.clientY;
    ptr.hasFlownOnce = true;
    updatePointerCoords(e.clientX, e.clientY, isTouch);

    if (isTouch) {
      ptr.active = true;
      ptr.cruise = false;
    } else if (!ptr.cruise) {
      ptr.active = true;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const isTouch = e.pointerType === 'touch';
    updatePointerCoords(e.clientX, e.clientY, isTouch);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ptr = pointerRef.current;
    if (e.pointerType === 'touch') {
      ptr.active = false;
      ptr.cruise = false;
      ptr.rawTouchX = null;
      ptr.rawTouchY = null;
      return;
    }

    const elapsed = performance.now() - ptr.downAt;
    const moved = Math.hypot(e.clientX - ptr.downX, e.clientY - ptr.downY);
    const wasQuickClick = elapsed < 220 && moved < 8;

    if (wasQuickClick) {
      const nextCruise = !ptr.cruise;
      ptr.cruise = nextCruise;
      ptr.active = nextCruise;
    } else {
      ptr.cruise = false;
      ptr.active = false;
    }
  };

  const handleUndo = () => {
    const commitX = getCommitX(sizeRef.current.w);
    if (undoLastCommit(engineRef.current, commitX)) {
      setCommittedText(engineRef.current.committedText);
      setWordCount(engineRef.current.stats.committedWords);
      setInSpellMode(engineRef.current.inSpellMode);
    }
  };

  const handleCopy = async () => {
    if (!committedText) return;
    try {
      await navigator.clipboard.writeText(committedText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  const handleSpeak = () => {
    if (!committedText || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(committedText);
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  };

  const handleClear = () => {
    resetWithIntents(contextText, presetId, false);
  };

  const handleApplyContext = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftContext.replace(/\s+/g, ' ').trim().slice(0, MAX_CONTEXT_CHARS);
    setDraftContext(trimmed);
    const matched = CONTEXT_PRESETS.find(
      (p) => p.context.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    const nextId = matched ? matched.id : 'custom';
    setPopover('none');
    resetWithIntents(trimmed, nextId, !matched);
  };

  const handleSaveApiKey = (e: React.FormEvent) => {
    e.preventDefault();
    expander.setClientApiKey(apiKeyDraft);
    setPopover('none');
    resetWithIntents(contextText, presetId, presetId === 'custom');
  };

  const isLiveActive =
    status.source === 'cerebras' || status.source === 'groq' || status.source === 'gemini';
  const isRateLimited =
    status.source === 'fallback' &&
    Boolean(status.lastError && /429|rate|quota|limit/i.test(status.lastError));
  const statusLabel =
    status.source === 'cerebras'
      ? 'Cerebras'
      : status.source === 'groq'
        ? 'Groq'
        : status.source === 'gemini'
          ? 'Gemini 3'
          : isRateLimited
            ? 'Rate limit'
            : status.lastError
              ? 'Fallback'
              : 'Demo';

  return (
    <div className="app-shell">
      <header className="top-bar">
        <h1 className="brand-mark">Dasher</h1>

        <button
          id="context-picker-btn"
          type="button"
          className="context-trigger"
          onClick={() => setPopover(popover === 'context' ? 'none' : 'context')}
          aria-expanded={popover === 'context'}
          aria-label="Change conversation context"
        >
          <span className="context-label">Context</span>
          <span className="context-value">
            {contextText.length > 0 ? contextText : 'Open canvas (free thought)'}
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>

        <button
          id="ai-status-btn"
          type="button"
          className="status-chip"
          onClick={() => setPopover(popover === 'settings' ? 'none' : 'settings')}
          title={status.lastError ?? 'Language model status'}
        >
          <span className={`status-dot ${isLiveActive ? 'is-live' : ''}`} />
          <span>{statusLabel}</span>
          {isLiveActive && status.latencyMs !== null ? (
            <span className="status-latency">{status.latencyMs}ms</span>
          ) : null}
        </button>

        <button
          id="tour-btn"
          type="button"
          className={`icon-btn ${tourOpen ? 'is-active' : ''}`}
          onClick={() => (tourOpen ? closeTour() : openTour())}
          aria-label="Quick tour"
          title="Quick tour"
        >
          <CircleHelp size={17} />
        </button>

        <button
          id="settings-btn"
          type="button"
          className={`icon-btn ${popover === 'settings' ? 'is-active' : ''}`}
          onClick={() => setPopover(popover === 'settings' ? 'none' : 'settings')}
          aria-label="Flight settings"
        >
          <SlidersHorizontal size={17} />
        </button>
      </header>

      <section className="output-bar" aria-label="Composed message">
        <div className="output-scroll" ref={outputScrollRef}>
          {committedText.length > 0 ? (
            <span id="composed-output" className="output-text">
              {committedText}
              <span className="output-caret" aria-hidden="true" />
            </span>
          ) : (
            <span className="output-placeholder">
              Steer right to fly · left to rewind
            </span>
          )}
        </div>

        <div className="output-actions">
          <button
            id="undo-btn"
            type="button"
            className="icon-btn"
            onClick={handleUndo}
            disabled={committedText.length === 0}
            aria-label="Undo last phrase"
            title="Undo"
          >
            <RotateCcw size={16} />
          </button>
          <button
            id="speak-btn"
            type="button"
            className="icon-btn"
            onClick={handleSpeak}
            disabled={committedText.length === 0}
            aria-label="Speak aloud"
            title="Speak"
          >
            <Volume2 size={16} />
          </button>
          <button
            id="copy-btn"
            type="button"
            className="icon-btn"
            onClick={() => void handleCopy()}
            disabled={committedText.length === 0}
            aria-label="Copy text"
            title="Copy"
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
          </button>
          <button
            id="clear-btn"
            type="button"
            className="icon-btn"
            onClick={handleClear}
            disabled={committedText.length === 0}
            aria-label="Clear message"
            title="Clear"
          >
            <X size={16} />
          </button>
        </div>
      </section>

      <main className="stage-wrap" ref={stageRef}>
        <canvas
          id="dasher-canvas"
          ref={canvasRef}
          className="flight-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          aria-label="Thought-Space Dasher continuous zooming canvas"
        />

        <div className="hud-metrics" aria-live="polite">
          <span>{wpm} WPM</span>
          <span>·</span>
          <span>{wordCount}w</span>
          {inSpellMode ? <span className="hud-badge">A–Z</span> : null}
          {status.inFlight > 0 && !isRebuildingRoot ? (
            <span className="hud-sync" aria-label="Loading next thoughts">
              · …
            </span>
          ) : null}
        </div>

        {isRebuildingRoot ? (
          <div className="hud-loading">Mapping thoughts…</div>
        ) : null}

        {rootError && !isRebuildingRoot ? (
          <div className="hud-error" role="status">
            <span>{rootError}</span>
            <button
              type="button"
              className="hud-error-btn"
              onClick={() => resetWithIntents(contextText, presetId, true)}
            >
              Retry
            </button>
            <button
              type="button"
              className="hud-error-btn"
              onClick={() => setRootError(null)}
              aria-label="Dismiss error"
            >
              ×
            </button>
          </div>
        ) : null}
      </main>

      {popover !== 'none' ? (
        <div
          className="popover-backdrop"
          onClick={() => setPopover('none')}
          aria-hidden="true"
        />
      ) : null}

      {popover === 'context' ? (
        <div className="popover-card" role="dialog" aria-label="Choose context">
          <div className="popover-head">
            <h2 className="popover-title">What are you replying to?</h2>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPopover('none')}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          <div className="preset-row">
            {CONTEXT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset-pill ${presetId === preset.id ? 'is-selected' : ''}`}
                onClick={() => {
                  setPopover('none');
                  resetWithIntents(preset.context, preset.id, false);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleApplyContext}>
            <div className="field-label-row">
              <label htmlFor="custom-context-input" className="field-label">
                Or paste any message / topic
              </label>
              <span
                id="context-char-counter"
                className={`char-counter ${draftContext.length >= MAX_CONTEXT_CHARS ? 'is-limit' : ''}`}
              >
                {draftContext.length}/{MAX_CONTEXT_CHARS}
              </span>
            </div>
            <textarea
              id="custom-context-input"
              className="text-input"
              rows={2}
              maxLength={MAX_CONTEXT_CHARS}
              value={draftContext}
              onChange={(e) => setDraftContext(e.target.value.slice(0, MAX_CONTEXT_CHARS))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="e.g. Hey, can you review the deck before 5?"
            />
            <div className="row-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setPopover('none')}
              >
                Cancel
              </button>
              <button
                id="apply-context-btn"
                type="submit"
                className="primary-btn"
              >
                Launch thoughts
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {popover === 'settings' ? (
        <div className="popover-card align-right" role="dialog" aria-label="Settings">
          <div className="popover-head">
            <h2 className="popover-title">Flight controls</h2>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPopover('none')}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          <div className="setting-group">
            <div className="setting-row">
              <span className="field-label" style={{ marginBottom: 0 }}>
                Zoom speed
              </span>
              <span className="setting-value">
                {speedMultiplier.toFixed(2).replace(/\.00$/, '.0')}× (
                {computeLatencyCappedMaxRate(status.emaLatencyMs, speedMultiplier).toFixed(2)}/s)
              </span>
            </div>
            <input
              id="speed-slider"
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={speedMultiplier}
              onChange={(e) => setSpeedMultiplier(Number(e.target.value))}
              className="range-slider"
            />
          </div>

          <div className="setting-group">
            <label className="setting-row" style={{ cursor: 'pointer' }}>
              <span className="field-label" style={{ marginBottom: 0 }}>
                Phone thumb offset
              </span>
              <input
                type="checkbox"
                checked={thumbOffsetEnabled}
                onChange={(e) => setThumbOffsetEnabled(e.target.checked)}
              />
            </label>
            <p className="help-note">
              Shifts the crosshair left of your finger so your thumb never hides incoming text.
            </p>
          </div>

          <div className="setting-group">
            <span className="field-label">How to fly</span>
            <ul className="controls-list">
              <li>Phone: hold anywhere to fly, lift finger to brake.</li>
              <li>Desktop: click to toggle cruise, or hold &amp; drag (Space pauses).</li>
              <li>Steer left of the line to rewind. Steer bottom for A–Z spelling.</li>
            </ul>
          </div>

          <div className="setting-group">
            <form onSubmit={handleSaveApiKey}>
              <label htmlFor="gemini-key-input" className="field-label">
                API key {status.hasServerKey ? '(server connected)' : '(Cerebras, Groq, or Gemini)'}
              </label>
              <input
                id="gemini-key-input"
                type="password"
                className="text-input"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={
                  status.hasServerKey
                    ? 'Optional: paste a Cerebras (csk-…), Groq (gsk_…), or Gemini key'
                    : 'csk-… (Cerebras), gsk_… (Groq), or AIza… (Gemini)'
                }
                autoComplete="off"
              />
              <p className="help-note">
                Stored only in your browser when set here. Keys from{' '}
                <a
                  href="https://cloud.cerebras.ai"
                  target="_blank"
                  rel="noreferrer"
                >
                  Cerebras
                </a>
                ,{' '}
                <a
                  href="https://console.groq.com/keys"
                  target="_blank"
                  rel="noreferrer"
                >
                  Groq
                </a>
                , or{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                >
                  Google AI Studio
                </a>
                .
              </p>
              <div className="row-actions">
                <button type="submit" className="primary-btn">
                  Save &amp; refresh
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {tourOpen ? <QuickTour onClose={closeTour} /> : null}
    </div>
  );
}
