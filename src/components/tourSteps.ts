export const TOUR_STORAGE_KEY = 'dasher_tour_seen_v1';

export type TourPlacement = 'center' | 'below' | 'canvas-bottom' | 'canvas-top';

export interface TourHint {
  readonly label: string;
  readonly detail: string;
}

export interface TourStep {
  readonly id: string;
  readonly title: string;
  readonly intro?: string;
  readonly body: string;
  readonly hints?: readonly TourHint[];
  readonly targetSelector: string | null;
  readonly placement: TourPlacement;
  readonly spotlightPad: number;
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to Thought-Space Dasher',
    intro: 'It only takes a minute, and you can exit any time.',
    body: 'Write full messages by steering instead of tapping keys. Built for eye-tracking, touch, or mouse—AI continuously predicts your next thoughts as colored blocks you fly into.',
    targetSelector: null,
    placement: 'center',
    spotlightPad: 0,
  },
  {
    id: 'context',
    title: 'Pick what you’re replying to',
    body: 'Choose a preset or paste any message or topic (up to 240 characters). Dasher maps out contrasting replies and opening lines tailored to it.',
    targetSelector: '#context-picker-btn',
    placement: 'below',
    spotlightPad: 4,
  },
  {
    id: 'fly',
    title: 'Steer right to write',
    body: 'Aim at the thought you want and steer right of the center line. Each phrase commits as it crosses the line, while AI generates the next layer ahead of you.',
    hints: [
      { label: 'Desktop', detail: 'Click to toggle cruise, or hold & drag (Space pauses)' },
      { label: 'Phone', detail: 'Hold anywhere to fly, lift your finger to stop' },
    ],
    targetSelector: '#dasher-canvas',
    placement: 'canvas-bottom',
    spotlightPad: 0,
  },
  {
    id: 'rewind-spell',
    title: 'Rewind or spell any word',
    body: 'Steer left of the center line to smoothly rewind and pick another path. For exact names or words, fly into the gray A–Z block at the bottom—then back into thoughts and AI will finish your word.',
    targetSelector: '#dasher-canvas',
    placement: 'canvas-top',
    spotlightPad: 0,
  },
  {
    id: 'output-settings',
    title: 'Speak, copy, or tune speed',
    body: 'Your message builds live here—undo, speak aloud, copy, or clear in one tap. Open Settings (top right) any time to adjust zoom speed, thumb offset, or add your own API key.',
    targetSelector: '.output-bar',
    placement: 'below',
    spotlightPad: 0,
  },
];
