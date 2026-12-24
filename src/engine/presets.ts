import type { RawIntentSpec, RawPhraseSpec, ToneKey } from './types.ts';

export interface ContextPreset {
  readonly id: string;
  readonly label: string;
  readonly context: string;
  readonly intents: readonly RawIntentSpec[];
}

export const CONTEXT_PRESETS: readonly ContextPreset[] = [
  {
    id: 'dinner',
    label: 'Dinner text',
    context: 'Hey, free for dinner around 7pm near Indiranagar?',
    intents: [
      {
        tag: 'Yes, in',
        tone: 'agree',
        weight: 0.34,
        phrases: [
          {
            text: "Yeah, I'm in —",
            weight: 0.42,
            next: [
              { text: 'where are we thinking?', weight: 0.38, endOfSentence: true },
              { text: '7pm works great for me.', weight: 0.28, endOfSentence: true },
              { text: 'might be 10 mins late though.', weight: 0.2, endOfSentence: true },
              { text: 'anyone else joining?', weight: 0.14, endOfSentence: true },
            ],
          },
          {
            text: 'Count me in!',
            weight: 0.32,
            next: [
              { text: 'Toit or somewhere new?', weight: 0.36, endOfSentence: true },
              { text: 'Send me the pin when you decide.', weight: 0.3, endOfSentence: true },
              { text: "I'm starving already.", weight: 0.2, endOfSentence: true },
              { text: 'Want me to book a table?', weight: 0.14, endOfSentence: true },
            ],
          },
          {
            text: 'Sounds great,',
            weight: 0.26,
            next: [
              { text: 'see you around 7!', weight: 0.42, endOfSentence: true },
              { text: 'pick the spot and I will meet you there.', weight: 0.34, endOfSentence: true },
              { text: 'craving something spicy tonight.', weight: 0.24, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Push later',
        tone: 'pivot',
        weight: 0.24,
        phrases: [
          {
            text: 'Can we push to 8?',
            weight: 0.46,
            next: [
              { text: 'Stuck wrapping up a call.', weight: 0.36, endOfSentence: true },
              { text: 'Traffic is brutal right now.', weight: 0.34, endOfSentence: true },
              { text: 'Need to swing by home first.', weight: 0.3, endOfSentence: true },
            ],
          },
          {
            text: '7 is tight for me,',
            weight: 0.32,
            next: [
              { text: 'how about 7:45?', weight: 0.44, endOfSentence: true },
              { text: "I'll catch up right after I finish here.", weight: 0.32, endOfSentence: true },
              { text: 'start without me and order starters!', weight: 0.24, endOfSentence: true },
            ],
          },
          {
            text: 'Free after 8:30',
            weight: 0.22,
            next: [
              { text: 'if that is not too late?', weight: 0.55, endOfSentence: true },
              { text: '— drinks instead?', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Ask where',
        tone: 'ask',
        weight: 0.18,
        phrases: [
          {
            text: 'Depends — where are we going?',
            weight: 0.45,
            next: [
              { text: 'Somewhere quiet or loud?', weight: 0.38, endOfSentence: true },
              { text: '12th Main or 100ft Road?', weight: 0.36, endOfSentence: true },
              { text: 'I know a great new ramen spot.', weight: 0.26, endOfSentence: true },
            ],
          },
          {
            text: 'Who all is coming?',
            weight: 0.32,
            next: [
              { text: 'Need to know my social battery budget.', weight: 0.45, endOfSentence: true },
              { text: 'Either way I am mostly in.', weight: 0.35, endOfSentence: true },
              { text: 'Should I loop Sam in too?', weight: 0.2, endOfSentence: true },
            ],
          },
          {
            text: 'What kind of food are we craving?',
            weight: 0.23,
            next: [
              { text: 'Thai, South Indian, or pizza?', weight: 0.55, endOfSentence: true },
              { text: 'Open to literally anything.', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Rain check',
        tone: 'decline',
        weight: 0.13,
        phrases: [
          {
            text: 'Rain check tonight?',
            weight: 0.48,
            next: [
              { text: 'Totally wiped after today.', weight: 0.42, endOfSentence: true },
              { text: 'Tomorrow or Friday instead?', weight: 0.38, endOfSentence: true },
              { text: 'Swamped with a deadline.', weight: 0.2, endOfSentence: true },
            ],
          },
          {
            text: "Can't make it tonight,",
            weight: 0.32,
            next: [
              { text: 'rain check for this weekend?', weight: 0.5, endOfSentence: true },
              { text: 'super sorry — owe you dinner next!', weight: 0.5, endOfSentence: true },
            ],
          },
          {
            text: 'Skipping tonight —',
            weight: 0.2,
            next: [
              { text: 'have fun and send pics!', weight: 0.55, endOfSentence: true },
              { text: 'catching up on sleep.', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Playful',
        tone: 'playful',
        weight: 0.11,
        phrases: [
          {
            text: 'Only if you pick a place with good dessert',
            weight: 0.42,
            next: [
              { text: '— deal?', weight: 0.5, endOfSentence: true },
              { text: 'and zero waiting line.', weight: 0.5, endOfSentence: true },
            ],
          },
          {
            text: 'Bold of you to assume I can survive Indiranagar traffic at 7',
            weight: 0.34,
            next: [
              { text: '— give me till 7:30!', weight: 0.55, endOfSentence: true },
              { text: 'but yes, leaving soon.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Say no more,',
            weight: 0.24,
            next: [
              { text: 'already putting shoes on.', weight: 0.55, endOfSentence: true },
              { text: 'you had me at dinner.', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'work',
    label: 'Work ping',
    context: 'Quick check — are we still shipping the beta tonight?',
    intents: [
      {
        tag: 'Ship it',
        tone: 'agree',
        weight: 0.34,
        phrases: [
          {
            text: 'Yep, on track for tonight.',
            weight: 0.46,
            next: [
              { text: 'Running final smoke tests now.', weight: 0.42, endOfSentence: true },
              { text: 'Should be live in about an hour.', weight: 0.35, endOfSentence: true },
              { text: 'Will drop the link here once deployed.', weight: 0.23, endOfSentence: true },
            ],
          },
          {
            text: 'All green on my end —',
            weight: 0.34,
            next: [
              { text: 'ready to flip the flag whenever you are.', weight: 0.5, endOfSentence: true },
              { text: 'just waiting on the final review.', weight: 0.5, endOfSentence: true },
            ],
          },
          {
            text: 'Shipping in 20 mins',
            weight: 0.2,
            next: [
              { text: 'unless staging catches something weird.', weight: 0.55, endOfSentence: true },
              { text: '— watch #releases!', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Cut scope',
        tone: 'pivot',
        weight: 0.25,
        phrases: [
          {
            text: 'Yes, if we cut one thing:',
            weight: 0.48,
            next: [
              { text: 'ship core flow tonight, polish edge cases tomorrow.', weight: 0.46, endOfSentence: true },
              { text: 'leave mobile settings behind a flag for now.', weight: 0.32, endOfSentence: true },
              { text: 'skip the migration until Monday.', weight: 0.22, endOfSentence: true },
            ],
          },
          {
            text: 'Mostly ready, one tiny catch —',
            weight: 0.32,
            next: [
              { text: 'Safari has a layout quirk I am fixing right now.', weight: 0.5, endOfSentence: true },
              { text: 'latency is spiky on cold starts.', weight: 0.5, endOfSentence: true },
            ],
          },
          {
            text: 'Soft launch tonight?',
            weight: 0.2,
            next: [
              { text: 'Internal link first, public tomorrow morning.', weight: 0.55, endOfSentence: true },
              { text: 'Safer than announcing at midnight.', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Hold off',
        tone: 'decline',
        weight: 0.19,
        phrases: [
          {
            text: 'Better to push to tomorrow morning.',
            weight: 0.5,
            next: [
              { text: 'Hit a nasty auth bug we should not rush.', weight: 0.45, endOfSentence: true },
              { text: 'Fresh eyes will save us a rollback.', weight: 0.35, endOfSentence: true },
              { text: 'Target 10am sharp instead.', weight: 0.2, endOfSentence: true },
            ],
          },
          {
            text: 'Not cleanly —',
            weight: 0.3,
            next: [
              { text: 'still chasing a failing CI test.', weight: 0.55, endOfSentence: true },
              { text: 'give me 2 more hours and I will call it.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Let us wait till tomorrow',
            weight: 0.2,
            next: [
              { text: 'so nobody is debugging at 1am.', weight: 1, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Need help',
        tone: 'ask',
        weight: 0.13,
        phrases: [
          {
            text: 'Can you hop on a 5-min huddle?',
            weight: 0.52,
            next: [
              { text: 'Need a second pair of eyes on this API bug.', weight: 0.55, endOfSentence: true },
              { text: 'Quick call to decide ship vs. wait.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Blocked on one thing:',
            weight: 0.48,
            next: [
              { text: 'still need the prod API key set.', weight: 0.55, endOfSentence: true },
              { text: 'waiting on design sign-off.', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Dry humor',
        tone: 'playful',
        weight: 0.09,
        phrases: [
          {
            text: 'Define "tonight"',
            weight: 0.55,
            next: [
              { text: '— before midnight or before sunrise?', weight: 0.6, endOfSentence: true },
              { text: 'because coffee says yes.', weight: 0.4, endOfSentence: true },
            ],
          },
          {
            text: 'Works on my machine,',
            weight: 0.45,
            next: [
              { text: 'shipping my laptop to prod now.', weight: 0.6, endOfSentence: true },
              { text: 'verifying prod in 5 mins.', weight: 0.4, endOfSentence: true },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'idea',
    label: 'Hot take',
    context: 'What if phones ditched keyboards completely?',
    intents: [
      {
        tag: 'Bold yes',
        tone: 'agree',
        weight: 0.34,
        phrases: [
          {
            text: 'Honestly, tiny glass keyboards are a relic.',
            weight: 0.42,
            next: [
              { text: 'We are tapping 1870s typewriter layouts with our thumbs.', weight: 0.44, endOfSentence: true },
              { text: 'Steering thoughts with one thumb feels way more natural.', weight: 0.34, endOfSentence: true },
              { text: 'Voice + continuous steering will replace tapping.', weight: 0.22, endOfSentence: true },
            ],
          },
          {
            text: 'LLMs finally make continuous steering viable —',
            weight: 0.34,
            next: [
              { text: 'you steer intent, not individual letters.', weight: 0.55, endOfSentence: true },
              { text: 'one gesture outputs a whole clause.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'I am literally proving it right now',
            weight: 0.24,
            next: [
              { text: 'without pressing a single key.', weight: 0.6, endOfSentence: true },
              { text: 'just by gliding through probabilities.', weight: 0.4, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Push back',
        tone: 'decline',
        weight: 0.24,
        phrases: [
          {
            text: 'Only if it never traps you when you go off-script.',
            weight: 0.46,
            next: [
              { text: 'Trying to type a friend’s name or URL breaks pure AI UIs.', weight: 0.55, endOfSentence: true },
              { text: 'You still need exact letter control on tap.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Muscle memory is brutally hard to beat —',
            weight: 0.34,
            next: [
              { text: 'people hit 60 WPM blindfolded on glass.', weight: 0.55, endOfSentence: true },
              { text: 'reading moving suggestions adds cognitive load.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Keyboards stay for precision,',
            weight: 0.2,
            next: [
              { text: 'steering wins for fast conversational replies.', weight: 1, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'How it works',
        tone: 'pivot',
        weight: 0.2,
        phrases: [
          {
            text: 'The trick is hybrid granularity:',
            weight: 0.5,
            next: [
              { text: 'big lanes for likely thoughts, A–Z hatch for exact spelling.', weight: 0.55, endOfSentence: true },
              { text: 'zoom through meaning first, letters only when needed.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Think of it like a flight simulator for language —',
            weight: 0.5,
            next: [
              { text: 'the AI lays the runway, your thumb steers the plane.', weight: 0.55, endOfSentence: true },
              { text: 'center lane is always the smartest guess.', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Ask back',
        tone: 'ask',
        weight: 0.13,
        phrases: [
          {
            text: 'What would replace it — voice, gaze, or gestures?',
            weight: 0.55,
            next: [
              { text: 'Voice fails in public; silent thumb steering works anywhere.', weight: 0.55, endOfSentence: true },
              { text: 'Probably a mix depending on where you are.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Would you actually give up QWERTY for a week?',
            weight: 0.45,
            next: [
              { text: 'Most people quit in 30 seconds unless it clicks fast.', weight: 1, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Playful',
        tone: 'playful',
        weight: 0.09,
        phrases: [
          {
            text: 'Wait till you try typing a Wi-Fi password in thought-space',
            weight: 0.55,
            next: [
              { text: '— thank goodness for the A–Z hatch.', weight: 1, endOfSentence: true },
            ],
          },
          {
            text: 'Finally my thumb gets a pilot’s license',
            weight: 0.45,
            next: [
              { text: 'instead of repetitive tapping duty.', weight: 1, endOfSentence: true },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'blank',
    label: 'Open canvas',
    context: '',
    intents: [
      {
        tag: 'Quick message',
        tone: 'agree',
        weight: 0.3,
        phrases: [
          {
            text: 'Hey, quick thought —',
            weight: 0.42,
            next: [
              { text: 'are you free for a quick call later?', weight: 0.4, endOfSentence: true },
              { text: 'wanted to run something by you.', weight: 0.35, endOfSentence: true },
              { text: 'just realized something interesting.', weight: 0.25, endOfSentence: true },
            ],
          },
          {
            text: 'On my way now,',
            weight: 0.33,
            next: [
              { text: 'should be there in 15 minutes.', weight: 0.55, endOfSentence: true },
              { text: 'grab me a coffee if you get there first?', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Thanks for sending that over —',
            weight: 0.25,
            next: [
              { text: 'taking a look right now.', weight: 0.55, endOfSentence: true },
              { text: 'looks super clean!', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Share idea',
        tone: 'pivot',
        weight: 0.25,
        phrases: [
          {
            text: 'I think the simplest version is',
            weight: 0.48,
            next: [
              { text: 'cutting everything that does not earn its place.', weight: 0.5, endOfSentence: true },
              { text: 'starting with one slice and proving it works.', weight: 0.5, endOfSentence: true },
            ],
          },
          {
            text: 'Wild idea:',
            weight: 0.52,
            next: [
              { text: 'what if we flipped the interface completely?', weight: 0.5, endOfSentence: true },
              { text: 'ship the risky version today and see what breaks.', weight: 0.5, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Ask',
        tone: 'ask',
        weight: 0.2,
        phrases: [
          {
            text: 'Quick question —',
            weight: 0.52,
            next: [
              { text: 'what do you think of this approach?', weight: 0.5, endOfSentence: true },
              { text: 'have you tried this before?', weight: 0.5, endOfSentence: true },
            ],
          },
          {
            text: 'Wait, how does',
            weight: 0.48,
            next: [
              { text: 'this feel on a phone compared to desktop?', weight: 0.55, endOfSentence: true },
              { text: 'that actually work under the hood?', weight: 0.45, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Update',
        tone: 'neutral',
        weight: 0.14,
        phrases: [
          {
            text: 'Quick update:',
            weight: 0.55,
            next: [
              { text: 'everything is live and tested.', weight: 0.55, endOfSentence: true },
              { text: 'still tweaking one rough edge.', weight: 0.45, endOfSentence: true },
            ],
          },
          {
            text: 'Running a few minutes behind,',
            weight: 0.45,
            next: [
              { text: 'will ping you as soon as I land.', weight: 1, endOfSentence: true },
            ],
          },
        ],
      },
      {
        tag: 'Playful',
        tone: 'playful',
        weight: 0.11,
        phrases: [
          {
            text: 'Not me flying through sentences',
            weight: 0.55,
            next: [
              { text: 'like a spaceship right now.', weight: 1, endOfSentence: true },
            ],
          },
          {
            text: 'Plot twist:',
            weight: 0.45,
            next: [
              { text: 'this actually works way better than expected.', weight: 1, endOfSentence: true },
            ],
          },
        ],
      },
    ],
  },
];

/**
 * Generates sensible local continuations whenever Gemini isn't connected yet
 * or while offline, so infinite zooming never hits a dead end.
 */
export function buildFallbackContinuations(
  typed: string,
  tone: ToneKey,
): RawPhraseSpec[] {
  const clean = typed.trim();
  const endsSentence = /[.!?]$/.test(clean);

  if (endsSentence) {
    return [
      { text: 'Let me know what works!', weight: 0.3, tone: 'agree', endOfSentence: true },
      { text: 'Also, one quick thing —', weight: 0.24, tone: 'pivot' },
      { text: 'What do you think?', weight: 0.2, tone: 'ask', endOfSentence: true },
      { text: 'Catch you soon.', weight: 0.15, tone },
      { text: 'Haha seriously though.', weight: 0.11, tone: 'playful', endOfSentence: true },
    ];
  }

  return [
    { text: 'and we can figure it out from there.', weight: 0.3, tone: 'agree', endOfSentence: true },
    { text: '— does that sound good?', weight: 0.24, tone: 'ask', endOfSentence: true },
    { text: 'but let me double-check first.', weight: 0.2, tone: 'pivot', endOfSentence: true },
    { text: 'if you are up for it.', weight: 0.15, tone, endOfSentence: true },
    { text: 'honestly way easier that way.', weight: 0.11, tone: 'playful', endOfSentence: true },
  ];
}
