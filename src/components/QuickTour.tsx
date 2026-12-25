import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { TOUR_STEPS, type TourStep } from './tourSteps';

interface RectSnapshot {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly bottom: number;
  readonly vw: number;
  readonly vh: number;
}

function measureTarget(selector: string | null): RectSnapshot | null {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!selector) {
    return null;
  }
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    top: r.top,
    left: r.left,
    width: r.width,
    height: r.height,
    bottom: r.bottom,
    vw,
    vh,
  };
}

function computeCardStyle(
  step: TourStep,
  rect: RectSnapshot | null,
  vw: number,
  vh: number,
): CSSProperties {
  const isCompact = vw < 640;

  if (step.placement === 'center' || !rect) {
    if (isCompact) {
      return { top: '50%', left: 12, right: 12, transform: 'translateY(-50%)' };
    }
    return {
      top: '50%',
      left: '50%',
      width: 416,
      maxWidth: 'calc(100vw - 32px)',
      transform: 'translate(-50%, -50%)',
    };
  }

  if (step.placement === 'canvas-bottom') {
    if (isCompact) {
      return { bottom: 14, left: 12, right: 12, transform: 'none' };
    }
    return {
      bottom: 18,
      left: '50%',
      width: 416,
      maxWidth: 'calc(100vw - 32px)',
      transform: 'translateX(-50%)',
    };
  }

  if (step.placement === 'canvas-top') {
    const top = rect.top + 14;
    if (isCompact) {
      return { top, left: 12, right: 12, transform: 'none' };
    }
    return {
      top,
      left: '50%',
      width: 416,
      maxWidth: 'calc(100vw - 32px)',
      transform: 'translateX(-50%)',
    };
  }

  // 'below' placement
  const top = Math.min(rect.bottom + 14, Math.max(16, vh - 260));
  if (isCompact) {
    return { top, left: 12, right: 12, transform: 'none' };
  }
  if (rect.width > vw * 0.7) {
    return {
      top,
      left: '50%',
      width: 416,
      maxWidth: 'calc(100vw - 32px)',
      transform: 'translateX(-50%)',
    };
  }
  const clampedLeft = Math.max(16, Math.min(rect.left, vw - 432));
  return {
    top,
    left: clampedLeft,
    width: 416,
    maxWidth: 'calc(100vw - 32px)',
    transform: 'none',
  };
}

export function QuickTour({ onClose }: { readonly onClose: () => void }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [measurement, setMeasurement] = useState<{
    readonly rect: RectSnapshot | null;
    readonly vw: number;
    readonly vh: number;
  }>(() => ({
    rect: null,
    vw: typeof window === 'undefined' ? 1280 : window.innerWidth,
    vh: typeof window === 'undefined' ? 800 : window.innerHeight,
  }));

  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  useEffect(() => {
    const targetSelector = step?.targetSelector ?? null;
    let rafId = 0;

    const update = () => {
      setMeasurement({
        rect: measureTarget(targetSelector),
        vw: window.innerWidth,
        vh: window.innerHeight,
      });
    };

    rafId = window.requestAnimationFrame(update);
    window.addEventListener('resize', update);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', update);
    };
  }, [step]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isLast) {
          onClose();
        } else {
          setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLast, onClose]);

  if (!step) return null;

  const { rect, vw, vh } = measurement;
  const hasSpotlight = Boolean(step.targetSelector && rect);
  const pad = step.spotlightPad;

  const spotlightStyle: CSSProperties | undefined = rect
    ? {
        top: Math.max(0, rect.top - pad),
        left: Math.max(0, rect.left - pad),
        width: Math.min(vw, rect.width + pad * 2),
        height: Math.min(vh, rect.height + pad * 2),
        borderRadius: pad > 0 ? 11 : 0,
      }
    : undefined;

  const cardStyle = computeCardStyle(step, rect, vw, vh);

  return (
    <>
      <div
        className={`tour-backdrop ${hasSpotlight ? '' : 'is-dimmed'}`}
        onClick={onClose}
        aria-hidden="true"
      />
      {hasSpotlight && spotlightStyle ? (
        <div className="tour-spotlight" style={spotlightStyle} aria-hidden="true" />
      ) : null}
      <div
        id="quick-tour-dialog"
        className="tour-card"
        style={cardStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-step-title"
      >
        <div className="tour-head">
          <div className="tour-progress" aria-label={`Step ${stepIndex + 1} of ${TOUR_STEPS.length}`}>
            {TOUR_STEPS.map((s, idx) => (
              <span
                key={s.id}
                className={`tour-dot ${idx === stepIndex ? 'is-active' : idx < stepIndex ? 'is-done' : ''}`}
              />
            ))}
            <span className="tour-step-count">
              {stepIndex + 1} / {TOUR_STEPS.length}
            </span>
          </div>
          <button
            id="tour-exit-btn"
            type="button"
            className="tour-exit-btn"
            onClick={onClose}
          >
            <span>Exit</span>
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <h2 id="tour-step-title" className="tour-title">
          {step.title}
        </h2>

        {step.intro ? (
          <p id="tour-intro-note" className="tour-intro">
            {step.intro}
          </p>
        ) : null}

        <p className="tour-body">{step.body}</p>

        {step.hints ? (
          <div className="tour-hints">
            {step.hints.map((hint) => (
              <div key={hint.label} className="tour-hint-row">
                <span className="tour-hint-label">{hint.label}</span>
                <span className="tour-hint-detail">{hint.detail}</span>
              </div>
            ))}
          </div>
        ) : null}

        <div className="tour-actions">
          {!isFirst ? (
            <button
              id="tour-back-btn"
              type="button"
              className="secondary-btn tour-nav-btn"
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back</span>
            </button>
          ) : (
            <span />
          )}

          <button
            id="tour-next-btn"
            type="button"
            className="primary-btn tour-nav-btn"
            onClick={() => {
              if (isLast) {
                onClose();
              } else {
                setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
              }
            }}
          >
            <span>{isFirst ? 'Start tour' : isLast ? 'Start flying' : 'Next'}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  );
}
