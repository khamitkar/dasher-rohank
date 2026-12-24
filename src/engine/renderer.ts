import { boxLeftEdge } from './flight';
import type { EngineState, ThoughtNode, ToneKey } from './types';

export interface RenderOptions {
  readonly width: number;
  readonly height: number;
  readonly commitX: number;
  readonly steerX: number;
  readonly steerY: number;
  readonly rawTouchX: number | null;
  readonly rawTouchY: number | null;
  readonly active: boolean;
  readonly isTouch: boolean;
  readonly isCompact: boolean;
  readonly nowMs: number;
  readonly showHint: boolean;
}

interface TonePalette {
  readonly fillEven: string;
  readonly fillOdd: string;
  readonly accent: string;
  readonly tagInk: string;
}

// Calm warm editorial palette — high legibility in daylight, zero neon or purple-on-dark
const TONE_PALETTE: Readonly<Record<ToneKey, TonePalette>> = {
  agree: {
    fillEven: '#DCE9DD',
    fillOdd: '#CEE0D0',
    accent: '#2D6A44',
    tagInk: '#1B492D',
  },
  pivot: {
    fillEven: '#F3E5CE',
    fillOdd: '#E9D6B7',
    accent: '#9A5B13',
    tagInk: '#6E3F0A',
  },
  ask: {
    fillEven: '#DAE6F1',
    fillOdd: '#C9DBEB',
    accent: '#255885',
    tagInk: '#173C5E',
  },
  decline: {
    fillEven: '#F1DDD7',
    fillOdd: '#E7CCC4',
    accent: '#9B3E2E',
    tagInk: '#722A1E',
  },
  playful: {
    fillEven: '#EFE8CF',
    fillOdd: '#E5DCBA',
    accent: '#7D6517',
    tagInk: '#59460B',
  },
  neutral: {
    fillEven: '#EAE6DD',
    fillOdd: '#DFDAD0',
    accent: '#57524A',
    tagInk: '#3A3630',
  },
};

const CANVAS_BG = '#F6F3EC';
const INK_PRIMARY = '#1A1816';
const INK_MUTED = '#5F5951';
const BORDER_COLOR = 'rgba(26, 24, 22, 0.11)';
const SPELL_FILL_EVEN = '#E7E2D8';
const SPELL_FILL_ODD = '#DDD7CB';
const SPELL_EXIT_FILL = '#24211E';
const SPELL_EXIT_INK = '#F6F3EC';

const FONT_SANS = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

const FADE_IN_MS = 210;

function drawLeftRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, h * 0.35, w * 0.35);
  ctx.beginPath();
  ctx.moveTo(x + w, y);
  ctx.lineTo(x + radius, y);
  ctx.quadraticCurveTo(x, y, x, y + radius);
  ctx.lineTo(x, y + h - radius);
  ctx.quadraticCurveTo(x, y + h, x + radius, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

/**
 * Clean word-boundary wrapping — refuses to render ugly 1-2 character truncated fragments.
 * Returns [] if the strip is too narrow to show even one meaningful word cleanly.
 */
function wrapCleanLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  if (maxWidth < 46) return [];
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!word) continue;
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (current.length === 0) {
      // Single word wider than strip: only truncate if at least 4 readable chars fit
      let trimmed = word;
      while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
        trimmed = trimmed.slice(0, -1);
      }
      if (trimmed.length < 4 && word.length >= 4) {
        return lines;
      }
      lines.push(trimmed.length < word.length ? `${trimmed}…` : word);
      if (lines.length >= maxLines) return lines;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        const lastIdx = lines.length - 1;
        let last = lines[lastIdx] ?? '';
        while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[lastIdx] = `${last.trimEnd()}…`;
        return lines;
      }
      // Start next line with this word
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
      } else {
        let trimmed = word;
        while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        if (trimmed.length >= 4) {
          lines.push(`${trimmed}…`);
        }
        return lines;
      }
    }
  }

  if (current.length > 0 && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function fillForNode(node: ThoughtNode, depth: number): { fill: string; accent: string; ink: string } {
  const p = node.payload;
  const isOdd = depth % 2 === 1;
  switch (p.kind) {
    case 'root':
      return { fill: CANVAS_BG, accent: INK_MUTED, ink: INK_PRIMARY };
    case 'intent': {
      const pal = TONE_PALETTE[p.tone];
      return {
        fill: isOdd ? pal.fillOdd : pal.fillEven,
        accent: pal.accent,
        ink: pal.tagInk,
      };
    }
    case 'phrase': {
      const pal = TONE_PALETTE[p.tone];
      return {
        fill: isOdd ? pal.fillOdd : pal.fillEven,
        accent: pal.accent,
        ink: INK_PRIMARY,
      };
    }
    case 'spell_gate':
      return { fill: SPELL_FILL_ODD, accent: INK_MUTED, ink: INK_PRIMARY };
    case 'char':
      return {
        fill: isOdd ? SPELL_FILL_ODD : SPELL_FILL_EVEN,
        accent: INK_MUTED,
        ink: INK_PRIMARY,
      };
    case 'spell_exit':
      return { fill: SPELL_EXIT_FILL, accent: '#D8A24A', ink: SPELL_EXIT_INK };
    default: {
      const _exhaustive: never = p;
      return _exhaustive;
    }
  }
}

function minDrawHeightFor(node: ThoughtNode): number {
  return node.payload.kind === 'char' ? 5 : 14;
}

function shouldRenderChildren(
  node: ThoughtNode,
  y0Norm: number,
  y1Norm: number,
  hPx: number,
  leftPx: number,
  width: number,
  height: number,
  depth: number,
): boolean {
  if (!node.children || node.children.length === 0) return false;
  if (depth === 0) return true;
  if (node.payload.kind === 'char' || node.payload.kind === 'spell_gate') {
    return hPx >= 26;
  }
  // Any active/approaching-commit box (>= 36% viewport height) MUST always show its children
  // so newly streamed Gemini thoughts are guaranteed visible on every screen size.
  if (y1Norm - y0Norm >= 0.36) return true;
  if (hPx < 48) return false;

  const childLeftPx = computeChildrenMinLeftPx(node, y0Norm, y1Norm, width, height);
  const parentStripW = childLeftPx - Math.max(0, leftPx) - 20;
  const minParentStrip =
    node.payload.kind === 'intent'
      ? width < 640
        ? 64
        : 80
      : width < 640
        ? 102
        : 140;

  return parentStripW >= minParentStrip;
}

function computeChildrenMinLeftPx(
  node: ThoughtNode,
  y0Norm: number,
  y1Norm: number,
  width: number,
  height: number,
): number {
  if (!node.children || node.children.length === 0) return width;
  const span = y1Norm - y0Norm;
  let minLeft = width;
  for (const child of node.children) {
    const chNorm = (child.hi - child.lo) * span;
    if (chNorm * height < minDrawHeightFor(child)) continue;
    const leftPx = boxLeftEdge(chNorm) * width;
    if (leftPx < minLeft) minLeft = leftPx;
  }
  return minLeft;
}

function drawSubtree(
  ctx: CanvasRenderingContext2D,
  node: ThoughtNode,
  y0Norm: number,
  y1Norm: number,
  depth: number,
  opts: RenderOptions,
  activeSet: ReadonlySet<string>,
  steerNormY: number,
): void {
  const { width, height, nowMs, active, commitX } = opts;
  if (depth > 8) return;
  if (y1Norm <= -0.02 || y0Norm >= 1.02) return;

  const hNorm = y1Norm - y0Norm;
  const hPx = hNorm * height;
  if (depth > 0 && hPx < minDrawHeightFor(node)) return;

  const isRoot = node.payload.kind === 'root';
  const y0Px = y0Norm * height;
  const leftPx = isRoot ? 0 : Math.max(-8, boxLeftEdge(hNorm) * width);
  const boxW = width - leftPx;
  const commitPx = commitX * width;

  const showKids = shouldRenderChildren(node, y0Norm, y1Norm, hPx, leftPx, width, height, depth);
  const fade =
    depth === 0 || node.bornAt === 0
      ? 1
      : Math.min(1, Math.max(0, (nowMs - node.bornAt) / FADE_IN_MS));

  if (!isRoot && boxW > 1) {
    const { fill, accent, ink } = fillForNode(node, depth);
    const isTargeted =
      active &&
      y0Norm <= steerNormY &&
      steerNormY <= y1Norm &&
      leftPx > commitPx - 20;

    ctx.save();
    if (fade < 1) ctx.globalAlpha = fade;

    drawLeftRoundedRect(ctx, leftPx, y0Px, boxW + 4, hPx, 5);
    ctx.fillStyle = fill;
    ctx.fill();

    if (isTargeted && depth <= 3) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.fill();
    }

    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = 1;
    ctx.stroke();

    if (
      hPx >= 16 &&
      (node.payload.kind === 'intent' ||
        node.payload.kind === 'phrase' ||
        node.payload.kind === 'spell_exit')
    ) {
      ctx.fillStyle = accent;
      ctx.globalAlpha = fade * (isTargeted ? 0.95 : 0.55);
      ctx.fillRect(leftPx + 1, y0Px + 3, 2.5, Math.max(4, hPx - 6));
      ctx.globalAlpha = fade;
    }

    const childLeftPx = showKids
      ? computeChildrenMinLeftPx(node, y0Norm, y1Norm, width, height)
      : width;

    let stripLeft = Math.max(10, leftPx + 12);
    const stripRight = Math.min(width - 10, childLeftPx - 10);

    // Prevent label text from colliding directly under the center crosshair reticle
    const cyPx = height * 0.5;
    const visTop = Math.max(8, y0Px + 6);
    const visBot = Math.min(height - 8, y0Px + hPx - 6);
    const visH = visBot - visTop;
    let labelCenterY = (visTop + visBot) * 0.5;

    if (
      Math.abs(labelCenterY - cyPx) < 16 &&
      stripLeft < commitPx + 16 &&
      stripRight > commitPx + 64
    ) {
      stripLeft = Math.max(stripLeft, commitPx + 18);
    } else if (
      Math.abs(labelCenterY - cyPx) < 16 &&
      stripLeft < commitPx + 16 &&
      visH > 72
    ) {
      labelCenterY = cyPx - 24;
    }

    const stripW = stripRight - stripLeft;

    if (depth > 0 && stripW >= 14 && visH >= 12) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        Math.max(0, leftPx + 2),
        Math.max(0, y0Px + 1),
        Math.max(0, childLeftPx - leftPx - 4),
        hPx - 2,
      );
      ctx.clip();

      const p = node.payload;
      switch (p.kind) {
        case 'intent': {
          const fontSize = Math.round(Math.min(13, Math.max(10, hPx * 0.13)));
          ctx.font = `700 ${fontSize}px ${FONT_SANS}`;
          ctx.fillStyle = ink;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          const tagText = p.tag.toUpperCase();
          const lines = wrapCleanLines(ctx, tagText, stripW, visH > fontSize * 2.8 ? 2 : 1);
          const lineH = fontSize * 1.25;
          const startY = labelCenterY - ((lines.length - 1) * lineH) / 2;
          lines.forEach((line, idx) => {
            ctx.fillText(line, stripLeft, startY + idx * lineH);
          });
          break;
        }
        case 'phrase': {
          const baseSize = Math.min(19, Math.max(12, Math.sqrt(hPx) * 1.38));
          const fontSize = Math.round(opts.isCompact ? Math.min(16, baseSize) : baseSize);
          const isCommitted = activeSet.has(node.id);
          ctx.font = `${isCommitted ? 600 : 500} ${fontSize}px ${FONT_SANS}`;
          ctx.fillStyle = ink;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          const maxLines = visH > fontSize * 3.8 ? 3 : visH > fontSize * 2.2 ? 2 : 1;
          const lines = wrapCleanLines(ctx, p.text, stripW, maxLines);
          const lineH = fontSize * 1.28;
          const startY = labelCenterY - ((lines.length - 1) * lineH) / 2;
          lines.forEach((line, idx) => {
            ctx.fillText(line, stripLeft, startY + idx * lineH);
          });

          if (node.expandState === 'pending' && node.children === null && hPx > 34) {
            const pulse = 0.4 + 0.45 * Math.sin(nowMs * 0.008);
            ctx.fillStyle = accent;
            ctx.globalAlpha = fade * pulse;
            const bottomClearY = Math.min(visBot - 12, y0Px + hPx - 14);
            const labelBottomY = startY + (lines.length - 0.5) * lineH;
            if (visH > 96 && width - leftPx > 180 && bottomClearY > labelBottomY + 14) {
              ctx.font = `500 11px ${FONT_MONO}`;
              ctx.textAlign = 'right';
              ctx.fillText('next thoughts…', width - 14, bottomClearY);
              ctx.textAlign = 'left';
            } else {
              ctx.beginPath();
              ctx.arc(width - 14, Math.max(visTop + 8, y0Px + 14), 3, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          break;
        }
        case 'spell_gate': {
          const fontSize = Math.round(Math.min(12, Math.max(10, hPx * 0.34)));
          ctx.font = `600 ${fontSize}px ${FONT_MONO}`;
          ctx.fillStyle = INK_MUTED;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(stripW > 76 ? 'A–Z  SPELL' : 'A–Z', stripLeft, labelCenterY);
          break;
        }
        case 'spell_exit': {
          const fontSize = Math.round(Math.min(13, Math.max(10, hPx * 0.3)));
          ctx.font = `600 ${fontSize}px ${FONT_SANS}`;
          ctx.fillStyle = SPELL_EXIT_INK;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(stripW > 118 ? '✦ Back to Thoughts' : '✦ Thoughts', stripLeft, labelCenterY);
          break;
        }
        case 'char': {
          const fontSize = Math.round(Math.min(22, Math.max(11, hPx * 0.56)));
          ctx.font = `600 ${fontSize}px ${FONT_MONO}`;
          ctx.fillStyle = INK_PRIMARY;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          const display = p.ch === ' ' ? '␣' : p.ch;
          ctx.fillText(display, stripLeft, labelCenterY);
          break;
        }
        default: {
          const _exhaustive: never = p;
          return _exhaustive;
        }
      }
      ctx.restore();
    }

    ctx.restore();
  }

  if (!showKids || !node.children) return;

  for (const child of node.children) {
    const cy0 = y0Norm + child.lo * hNorm;
    const cy1 = y0Norm + child.hi * hNorm;
    drawSubtree(ctx, child, cy0, cy1, depth + 1, opts, activeSet, steerNormY);
  }
}

export function renderFlightCanvas(
  ctx: CanvasRenderingContext2D,
  state: EngineState,
  opts: RenderOptions,
): void {
  const {
    width,
    height,
    commitX,
    steerX,
    steerY,
    rawTouchX,
    rawTouchY,
    active,
    isTouch,
    isCompact,
    showHint,
  } = opts;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = CANVAS_BG;
  ctx.fillRect(0, 0, width, height);

  const activeSet = new Set(state.activePathIds);

  drawSubtree(ctx, state.root, state.rootY0, state.rootY1, 0, opts, activeSet, steerY);

  // Calm translucent veil left of the commit line so committed trail steps back visually
  const commitPx = Math.round(commitX * width);
  const veilGrad = ctx.createLinearGradient(0, 0, commitPx, 0);
  veilGrad.addColorStop(0, 'rgba(246, 243, 236, 0.78)');
  veilGrad.addColorStop(0.85, 'rgba(246, 243, 236, 0.42)');
  veilGrad.addColorStop(1, 'rgba(246, 243, 236, 0.1)');
  ctx.fillStyle = veilGrad;
  ctx.fillRect(0, 0, commitPx, height);

  // Architectural commit line & centered crosshair
  const cyPx = height * 0.5;
  ctx.save();
  ctx.strokeStyle = active ? 'rgba(26, 24, 22, 0.34)' : 'rgba(26, 24, 22, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(commitPx + 0.5, 0);
  ctx.lineTo(commitPx + 0.5, height);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(commitPx - 10, cyPx + 0.5);
  ctx.lineTo(commitPx + 10, cyPx + 0.5);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(commitPx, cyPx, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = CANVAS_BG;
  ctx.fill();
  ctx.strokeStyle = active ? '#1A1816' : 'rgba(26, 24, 22, 0.48)';
  ctx.lineWidth = 1.75;
  ctx.stroke();

  if (active) {
    const sx = steerX * width;
    const sy = steerY * height;
    const isReversing = steerX < commitX - 0.024;

    ctx.strokeStyle = isReversing ? 'rgba(155, 62, 46, 0.65)' : 'rgba(26, 24, 22, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(commitPx, cyPx);
    ctx.lineTo(sx, sy);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = isReversing ? '#9B3E2E' : '#1A1816';
    ctx.fill();

    if (isTouch && rawTouchX !== null && rawTouchY !== null) {
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(26, 24, 22, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rawTouchX, rawTouchY);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(rawTouchX, rawTouchY, 16, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(26, 24, 22, 0.22)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  } else if (showHint) {
    // Crisp, zero-collision floating pill anchored cleanly in the upper-left open air
    const hintText =
      isTouch || isCompact ? 'Hold & glide right →' : 'Click or drag right to fly →';
    ctx.font = `500 12px ${FONT_SANS}`;
    const tw = ctx.measureText(hintText).width;
    const padX = 11;
    const pillW = tw + padX * 2;
    const bx = 12;
    const by = 14;
    ctx.fillStyle = 'rgba(26, 24, 22, 0.86)';
    ctx.beginPath();
    ctx.roundRect(bx, by, pillW, 28, 14);
    ctx.fill();
    ctx.fillStyle = CANVAS_BG;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(hintText, bx + padX, by + 14.5);
  }

  ctx.restore();
}
