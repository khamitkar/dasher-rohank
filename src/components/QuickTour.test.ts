import { describe, expect, it } from 'vitest';
import { TOUR_STEPS } from './tourSteps.ts';

const VALID_SELECTORS = new Set(['#context-picker-btn', '#dasher-canvas', '.output-bar']);

describe('QuickTour steps', () => {
  it('defines 5 steps with the exact requested opening line on step 1', () => {
    expect(TOUR_STEPS).toHaveLength(5);
    expect(TOUR_STEPS[0]?.id).toBe('welcome');
    expect(TOUR_STEPS[0]?.intro).toBe('It only takes a minute, and you can exit any time.');
    expect(TOUR_STEPS[0]?.targetSelector).toBeNull();
    expect(TOUR_STEPS[0]?.placement).toBe('center');
  });

  it('uses real target selectors and docks the rewind/spell step at canvas-top', () => {
    for (const step of TOUR_STEPS) {
      expect(step.title.trim().length).toBeGreaterThan(0);
      expect(step.body.trim().length).toBeGreaterThan(0);
      if (step.targetSelector !== null) {
        expect(VALID_SELECTORS.has(step.targetSelector)).toBe(true);
      }
    }

    const rewindStep = TOUR_STEPS.find((s) => s.id === 'rewind-spell');
    expect(rewindStep?.placement).toBe('canvas-top');
    expect(rewindStep?.targetSelector).toBe('#dasher-canvas');
  });
});
