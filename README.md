# Thought-Space Dasher

A continuous zooming text-entry web app for phone and desktop — steer through AI-predicted thoughts and phrases in one smooth motion instead of tapping a keyboard.

**Live app:** [dasher-rohank.vercel.app](https://dasher-rohank.vercel.app)

![Thought-Space Dasher desktop flight view](docs/desktop-flight.png)

## What it does

- **Fly through ideas, not letters** — The most likely reply directions (`Yes, in`, `Push later`, `Ask where`, `Rain check`) sit right in front of your crosshair; steer right to commit phrases and left to rewind cleanly.
- **Ultra-fast live continuations** — Prefetches the next layer of phrases ahead of your crosshair using **Cerebras (`qwen-3.8-27b`)** with automatic **Groq (`qwen/qwen3.8-27b`)** and **Gemini (`gemini-3.1-flash-lite`)** fallback, pacing max zoom speed to live generation latency so you never hit a blank wall.
- **Always-on A–Z escape lane** — Steer into the bottom `A–Z` strip anytime to spell names or unusual words with zero-latency character prediction, then jump right back into thoughts.
- **Built for phone & desktop** — Touch thumb-offset keeps incoming text clear of your finger on phones; desktop supports click-to-cruise, hold-and-drag, `Space` to pause, plus one-tap undo, copy, and speak aloud.

<p align="center">
  <img src="docs/mobile-home.png" alt="Mobile start view with semantic intent lanes" width="260" />
  &nbsp;&nbsp;&nbsp;
  <img src="docs/mobile-flight.png" alt="Mobile mid-flight view with live AI continuations" width="260" />
</p>

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. Run tests with `npm test`.

To enable live AI continuations locally, set `CEREBRAS_API_KEY`, `GROQ_API_KEY`, or `GEMINI_API_KEY` in your environment — or paste a key from [Cerebras](https://cloud.cerebras.ai), [Groq](https://console.groq.com/keys), or [Google AI Studio](https://aistudio.google.com/apikey) in the Settings menu.

## Stack

- **Frontend:** React 19, TypeScript, Vite, HTML5 Canvas 2D, Vanilla CSS
- **Backend:** Vercel Serverless Function (`api/expand.ts`)
- **AI:** Cerebras (`qwen-3.8-27b` primary, `inkling-2-small` fallback) + Groq (`qwen/qwen3.8-27b`, `openai/gpt-oss-120b` fallbacks) + Google Gemini (`gemini-3.1-flash-lite` fallback)
