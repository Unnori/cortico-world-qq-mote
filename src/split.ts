import { SPLIT_DEFAULTS, type ResolvedSplitConfig, type SignatureConfig, type SplitPace } from './config.ts';

/** 与文本等长的边界标记：此字符表示不可切分（代码块 / 行内代码 / 列表项 / URL / CQ 码）。 */
const MASK = '\uE000';
const SOFT = new Set(['！', '？', '!', '?', '…', '～', '~']);
const HARD_STOP = new Set(['。', '．']);
const SOFT_SUFFIX = /[\p{So}\p{M}\p{Emoji_Modifier}\p{Pe}\p{Pf}\u200d\ufe0e\ufe0f]/u;
const CLOSE_QUOTE = /[”’」』）)】\]]/;
const LIST_LINE_RE = /^\s*(?:[-*+•]|\d+[.)、]|[①-⑳])\s+/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

const PACE_MULT: Readonly<Record<SplitPace, number>> = {
  none: 0,
  fast: 0.6,
  normal: 1.0,
  slow: 1.5,
};

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);
const isMasked = (b: string, i: number) => b[i] === MASK;

function maskRange(buf: string[], start: number, end: number): void {
  for (let i = Math.max(0, start); i < Math.min(buf.length, end); i++) buf[i] = MASK;
}

/**
 * 预处理出站文本并生成等长边界字符串：
 * 遮罩围栏代码块、行内代码、列表项（及相邻列表项间的换行）、URL 与 CQ 码，
 * 避免机械切分破坏代码、链接或结构化列表。
 */
export function prepareSplitBoundaries(rawText: string): { text: string; boundaries: string } {
  const text = rawText.replace(/\r\n?/g, '\n').trim();
  const buf = Array.from({ length: text.length }, (_, i) => text[i]);

  // 1. 围栏代码块与列表行扫描（按行偏移精确遮罩，保持与 text UTF-16 等长）
  let pos = 0;
  let inFence: { ch: string; len: number; start: number } | undefined;
  let prevWasList = false;
  let prevLineEnd = -1;
  while (pos <= text.length) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? text.length : nl;
    const line = text.slice(pos, end);
    if (inFence) {
      const close = FENCE_RE.exec(line);
      if (close && close[1][0] === inFence.ch && close[1].length >= inFence.len && line.slice(close[0].length).trim() === '') {
        maskRange(buf, inFence.start, end);
        inFence = undefined;
      }
      prevWasList = false;
    } else {
      const open = FENCE_RE.exec(line);
      if (open) {
        inFence = { ch: open[1][0], len: open[1].length, start: pos };
        prevWasList = false;
      } else {
        const isList = LIST_LINE_RE.test(line);
        if (isList) {
          maskRange(buf, pos, end);
          // 连续两行列表项之间的换行一并遮罩，保证列表整体不拆散
          if (prevWasList && prevLineEnd >= 0) buf[prevLineEnd] = MASK;
        }
        prevWasList = isList;
      }
    }
    prevLineEnd = nl;
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (inFence) maskRange(buf, inFence.start, text.length);

  // 2. 行内反引号代码 `...`
  let i = 0;
  while (i < text.length) {
    if (buf[i] === MASK || text[i] !== '`') { i++; continue; }
    let ticks = 0;
    while (text[i + ticks] === '`') ticks++;
    const close = text.indexOf('`'.repeat(ticks), i + ticks);
    if (close === -1 || text.slice(i + ticks, close).includes('\n')) {
      i += ticks;
      continue;
    }
    maskRange(buf, i, close + ticks);
    i = close + ticks;
  }

  // 3. URL 与 CQ 码（防止其中的 . ? ~ 等符号被误切）
  for (const re of [/https?:\/\/\S+/g, /\[CQ:[^\]]+\]/g]) {
    for (const m of text.matchAll(re)) {
      if (m.index !== undefined) maskRange(buf, m.index, m.index + m[0].length);
    }
  }

  return { text, boundaries: buf.join('') };
}

function isAsciiStop(text: string, boundaries: string, i: number): boolean {
  if (text[i] !== '.' || isMasked(boundaries, i)) return false;
  if (text[i - 1] === '.' || text[i + 1] === '.') return false;
  return isSpace(text[i + 1]);
}

function isEllipsisAt(text: string, boundaries: string, i: number): boolean {
  if (text[i] !== '.' || text[i + 1] !== '.' || isMasked(boundaries, i) || isMasked(boundaries, i + 1)) return false;
  // 排除相对路径 ../ 或 ..\
  let end = i;
  while (text[end] === '.' && !isMasked(boundaries, end)) end++;
  const next = text[end];
  return next !== '/' && next !== '\\';
}

function isSoftAt(text: string, boundaries: string, i: number): boolean {
  if (isMasked(boundaries, i)) return false;
  return SOFT.has(text[i]) || isEllipsisAt(text, boundaries, i);
}

/** 吞并连续情绪标点、其间空白、Emoji 修饰符与闭合括号/引号，使标点簇完整贴在前一条末尾。 */
function softClusterEnd(text: string, boundaries: string, start: number): number {
  let i = start;
  while (i < text.length) {
    if (isMasked(boundaries, i)) break;
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (SOFT.has(ch) || ch === '.') {
      if (ch === '.' && !isEllipsisAt(text, boundaries, i)) {
        // 连续省略号后的尾随单点继续吞并
        if (i > start && text[i - 1] === '.') { i++; continue; }
        break;
      }
      if (ch === '.' && isEllipsisAt(text, boundaries, i)) {
        while (i < text.length && text[i] === '.' && !isMasked(boundaries, i)) i++;
        continue;
      }
      i += ch.length;
      continue;
    }
    if (SOFT_SUFFIX.test(ch)) {
      i += ch.length;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      let j = i;
      while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j++;
      if (j < text.length && isSoftAt(text, boundaries, j)) { i = j; continue; }
      break;
    }
    break;
  }
  return i;
}

/** 剥除未受遮罩保护的生硬句尾句号（。 / ． / 单个英文 .）；遇闭引号时保持引号完整不拆坏。 */
function trimTrailingStop(seg: string, segBoundaries: string): string {
  let end = seg.length;
  while (end > 0 && isSpace(seg[end - 1])) end--;
  if (end === 0) return '';
  const last = seg[end - 1];
  if (isMasked(segBoundaries, end - 1)) return seg.slice(0, end).trim();
  if (HARD_STOP.has(last)) {
    return seg.slice(0, end - 1).trimEnd();
  }
  if (last === '.' && (end === 1 || seg[end - 2] !== '.')) {
    return seg.slice(0, end - 1).trimEnd();
  }
  return seg.slice(0, end).trim();
}

function splitByNewlines(text: string, boundaries: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const isCut = i === text.length || (text[i] === '\n' && !isMasked(boundaries, i));
    if (!isCut) continue;
    const raw = text.slice(start, i);
    const b = boundaries.slice(start, i);
    const cleaned = trimTrailingStop(raw, b);
    if (cleaned) parts.push(cleaned);
    start = i + 1;
  }
  return parts;
}

function splitByStops(text: string, boundaries: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (isMasked(boundaries, i)) continue;
    const isStop = HARD_STOP.has(text[i]) || isAsciiStop(text, boundaries, i);
    if (!isStop) continue;
    // 若句号紧跟闭引号/括号，保留完整 `。”` 并归入前段，以免引号悬空
    if (text[i + 1] && CLOSE_QUOTE.test(text[i + 1]) && !isMasked(boundaries, i + 1)) {
      let q = i + 1;
      while (q < text.length && CLOSE_QUOTE.test(text[q]) && !isMasked(boundaries, q)) q++;
      const piece = text.slice(start, q).trim();
      if (piece) parts.push(piece);
      start = q;
      i = q - 1;
      continue;
    }
    const piece = text.slice(start, i).trim();
    if (piece) parts.push(piece);
    start = i + 1;
  }
  const tail = text.slice(start);
  const tailB = boundaries.slice(start);
  const cleanedTail = parts.length > 0 ? trimTrailingStop(tail, tailB) : tail.trim();
  if (cleanedTail) parts.push(cleanedTail);
  return parts;
}

function splitBySoftPunct(text: string, boundaries: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (!isSoftAt(text, boundaries, i)) continue;
    const end = softClusterEnd(text, boundaries, i);
    const piece = text.slice(start, end).trim();
    if (piece) parts.push(piece);
    start = end;
    i = end - 1;
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * 参考 cortico-world-wechat-claw 的单层优先级机械切分（段内绝不二次混切）：
 * 1) 换行 `\n` -> 剥除行尾句号；
 * 2) 句号 `。` / `．` / 句尾英文 `. ` -> 剥除句尾句号（保留小数、域名、版本号与闭引号）；
 * 3) 情绪标点簇 `！？!?…～~` / `...` -> 保留标点簇与闭引号/Emoji 在前段末尾。
 */
export function splitSegments(rawText: string, precomputedBoundaries?: string): string[] {
  const { text, boundaries } = precomputedBoundaries !== undefined && precomputedBoundaries.length === rawText.length
    ? { text: rawText, boundaries: precomputedBoundaries }
    : prepareSplitBoundaries(rawText);
  if (!text) return [];

  const byLine = splitByNewlines(text, boundaries);
  if (byLine.length >= 2) return byLine;

  const byStop = splitByStops(text, boundaries);
  if (byStop.length >= 2) return byStop;

  const bySoft = splitBySoftPunct(text, boundaries);
  if (bySoft.length >= 2) return bySoft;

  return [text];
}

export interface SplitBubbleOptions {
  maxChunks?: number;
  maxParts?: number;
}

export interface PlannedSplitBubbles {
  chunks: string[];
  waitsMs: number[];
  cancelledByThreshold: boolean;
}

export function segmentDelayMs(nextChunk: string, pace: SplitPace = 'normal', overrideMs?: number): number {
  if (overrideMs !== undefined) return Math.max(0, overrideMs);
  const mult = PACE_MULT[pace] ?? 1.0;
  if (mult <= 0) return 0;
  const chars = Array.from(nextChunk).length;
  const base = Math.max(350, Math.min(2400, 300 + chars * 50));
  const jitter = 0.88 + Math.random() * 0.24;
  return Math.round(base * mult * jitter);
}

/**
 * 规划本次回复的气泡拆分与每段发出前的停顿时间。
 * 当语义段数超过 `maxParts` 时取消分段，恢复完整原文整条发出，避免长解答在群里刷屏。
 */
export function planSplitBubbles(
  bodyText: string,
  cfg?: Partial<ResolvedSplitConfig>,
  fixedPauseMs?: number,
): PlannedSplitBubbles {
  const trimmed = bodyText.trim();
  if (!trimmed) return { chunks: [], waitsMs: [], cancelledByThreshold: false };
  const enabled = cfg?.enabled !== false;
  if (!enabled) return { chunks: [trimmed], waitsMs: [0], cancelledByThreshold: false };

  const maxParts = Math.max(2, Math.min(6, Math.floor(cfg?.maxParts ?? SPLIT_DEFAULTS.maxParts)));
  const pace: SplitPace = cfg?.pace ?? SPLIT_DEFAULTS.pace;
  const { text, boundaries } = prepareSplitBoundaries(trimmed);
  const parts = splitSegments(text, boundaries);
  if (parts.length <= 1 || parts.length > maxParts) {
    return { chunks: [trimmed], waitsMs: [0], cancelledByThreshold: parts.length > maxParts };
  }
  const waitsMs = parts.map((chunk, idx) => (idx === 0 ? 0 : segmentDelayMs(chunk, pace, fixedPauseMs)));
  return { chunks: parts, waitsMs, cancelledByThreshold: false };
}

/**
 * 机械签名挂载：
 * - 单条气泡：直接对整条应用签名；
 * - 多条气泡：绝不在每条重复添加！开头签名仅挂第 1 条，末尾签名仅挂最后 1 条。
 */
export async function signPlannedChunks(
  chunks: readonly string[],
  sigCfg: SignatureConfig,
  applyFn: (body: string) => Promise<string>,
): Promise<string[]> {
  if (!chunks.length) return [];
  if (!sigCfg.enabled) return [...chunks];
  if (chunks.length === 1) return [await applyFn(chunks[0])];
  const out = [...chunks];
  if (sigCfg.position === 'prefix') {
    out[0] = await applyFn(out[0]);
  } else {
    out[out.length - 1] = await applyFn(out[out.length - 1]);
  }
  return out;
}

/** 计算下一段实际等待毫秒数；累计等待到达 `maxTotalSec` 上限后剩余气泡直接连发。 */
export function takeSplitWaitMs(
  plannedWaitMs: number,
  sleptMs: number,
  maxTotalSec: number,
  budgetCut: boolean,
  hasFixedOverride: boolean,
): { waitMs: number; nextSleptMs: number; nextBudgetCut: boolean } {
  if (plannedWaitMs <= 0) return { waitMs: 0, nextSleptMs: sleptMs, nextBudgetCut: budgetCut };
  if (hasFixedOverride) return { waitMs: plannedWaitMs, nextSleptMs: sleptMs + plannedWaitMs, nextBudgetCut: false };
  const maxTotalMs = Math.max(0, maxTotalSec) * 1000;
  if (budgetCut || maxTotalMs === 0 || sleptMs + plannedWaitMs > maxTotalMs) {
    return { waitMs: 0, nextSleptMs: sleptMs, nextBudgetCut: true };
  }
  return { waitMs: plannedWaitMs, nextSleptMs: sleptMs + plannedWaitMs, nextBudgetCut: false };
}

/** 兼容旧调用的机械式短气泡拆分入口。 */
export function splitReplyBubbles(text: string, opts: SplitBubbleOptions = {}): string[] {
  const maxParts = Math.max(2, Math.min(6, Math.floor(opts.maxParts ?? opts.maxChunks ?? SPLIT_DEFAULTS.maxParts)));
  return planSplitBubbles(text, { enabled: true, maxParts, pace: 'none' }).chunks;
}

export function bubblePauseMs(nextChunk: string, overrideMs?: number): number {
  if (overrideMs !== undefined) return Math.max(0, overrideMs);
  return segmentDelayMs(nextChunk, 'normal');
}
