import { createHash } from 'node:crypto';
import type { BlobInput, ModelFacts } from 'cortico/core/types.ts';
import type { Line } from './normalize.ts';
import { gifGridOverlaySvg, isProtocolSticker } from './sticker-ai.ts';

export const MAX_ATTACHMENTS = 4;
export const MAX_BYTES = 10_000_000;
export const MAX_IMAGE_EDGE = 1024;
export const TALL_ASPECT_RATIO = 2.2;
export const MAX_TALL_SLICES = 4;
export const TALL_OVERLAP_PX = 24;
export const RECENT_MEDIA_LINES = 15;
export const RECENT_MEDIA_AGE_MS = 10 * 60_000;

const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX_ENTRIES = 32;
const CACHE_MAX_BYTES = 16 * 1024 * 1024;
const cdn = new Set(['multimedia.nt.qq.com.cn', 'multimedia.nt.qq.com', 'gchat.qpic.cn', 'c2cpicdw.qpic.cn']);
type Source = NonNullable<Line['media']>[number];
type Candidate = Source & { ref: string };

interface MediaPart {
  mime: string;
  bytes: Buffer;
  digest: string;
  animatedGrid?: boolean;
}

interface CachedMedia {
  parts: MediaPart[];
  totalBytes: number;
  rawBytes: number;
  expiresAt: number;
}

/** 按 scope 隔离的有界内存媒体缓存，绝不跨群共享。 */
export class MediaCache {
  private readonly entries = new Map<string, CachedMedia>();
  private totalBytes = 0;

  get(scope: string, type: Source['type'], url: string, now = Date.now()): CachedMedia | undefined {
    const key = `${scope}\0${type}\0${url}`;
    const hit = this.entries.get(key);
    if (!hit) return;
    if (hit.expiresAt <= now) {
      this.entries.delete(key);
      this.totalBytes -= hit.totalBytes;
      return;
    }
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  set(
    scope: string,
    type: Source['type'],
    url: string,
    value: { parts: MediaPart[]; rawBytes: number },
    now = Date.now(),
  ) {
    const entryBytes = value.parts.reduce((sum, p) => sum + p.bytes.length, 0);
    if (entryBytes > CACHE_MAX_BYTES / 2) return;
    const key = `${scope}\0${type}\0${url}`;
    const prev = this.entries.get(key);
    if (prev) {
      this.entries.delete(key);
      this.totalBytes -= prev.totalBytes;
    }
    const entry: CachedMedia = { ...value, totalBytes: entryBytes, expiresAt: now + CACHE_TTL_MS };
    this.entries.set(key, entry);
    this.totalBytes += entryBytes;
    for (const [k, v] of this.entries) {
      if (this.entries.size <= CACHE_MAX_ENTRIES && this.totalBytes <= CACHE_MAX_BYTES && v.expiresAt > now) break;
      this.entries.delete(k);
      this.totalBytes -= v.totalBytes;
    }
  }

  clear(scope?: string) {
    if (!scope) {
      this.entries.clear();
      this.totalBytes = 0;
      return;
    }
    const prefix = `${scope}\0`;
    for (const [k, v] of this.entries) {
      if (!k.startsWith(prefix)) continue;
      this.entries.delete(k);
      this.totalBytes -= v.totalBytes;
    }
  }

  deleteUrls(scope: string, urls: readonly string[]) {
    if (!urls.length) return;
    const set = new Set(urls);
    const prefix = `${scope}\0`;
    for (const [k, v] of this.entries) {
      if (!k.startsWith(prefix)) continue;
      const sep = k.indexOf('\0', prefix.length);
      const url = sep >= 0 ? k.slice(sep + 1) : '';
      if (!set.has(url)) continue;
      this.entries.delete(k);
      this.totalBytes -= v.totalBytes;
    }
  }
}

export function ordinaryImage(row: Line) {
  return !!row.media?.some(m => m.type === 'image' && !isProtocolSticker(m));
}

/** 群聊仅允许本轮关联媒体与直引；私聊保留原有附件窗口。 */
export function candidates(rows: readonly Line[]): Candidate[] {
  const trigger = rows.at(-1);
  if (!trigger) return [];
  const context = trigger.groupContext;
  const quote = trigger.reply ?? context?.quote;
  const explicit = context && rows.some(row => (row.id === quote || row === trigger || context.linked.has(row.id))
    && row.media?.some(m => m.type === 'image'));
  const recent: Candidate[] = [];
  let pinned: Candidate | undefined;
  const lastIndex = rows.length - 1;
  for (let i = lastIndex; i >= 0; i--) {
    const line = rows[i];
    const isTrigger = i === lastIndex;
    const isQuote = !!quote && quote === line.id;
    const fallback = context && !explicit && line.id === context.recent;
    const isRecent = context ? context.linked.has(line.id) || fallback
      : (lastIndex - i) <= RECENT_MEDIA_LINES && (trigger.atMs - line.atMs) <= RECENT_MEDIA_AGE_MS;
    if (!isTrigger && !isQuote && !isRecent) continue;
    for (const [index, item] of (line.media ?? []).entries()) {
      if (context && !isTrigger && !isQuote && (item.type !== 'image' || isProtocolSticker(item))) continue;
      const candidate = { ...item, ref: `m${i + 1}#${item.ordinal ?? index + 1}` };
      if (!pinned && isQuote && item.type === 'image') pinned = candidate;
      else if (isTrigger || isRecent || (context && isQuote && item.type === 'image')) recent.push(candidate);
      if (fallback) break;
    }
  }
  if (pinned) recent.unshift(pinned);
  const seen = new Set<string>();
  return recent.filter(item => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  }).slice(0, MAX_ATTACHMENTS);
}

export function deliveredMediaIds(rows: readonly Line[], blobs: readonly BlobInput[]) {
  const ids = new Set<string>();
  for (const blob of blobs) {
    const ref = /^来自m(\d+)#/.exec(blob.fallbackText ?? '');
    const row = ref && rows[Number(ref[1]) - 1];
    if (row) ids.add(row.id);
  }
  return ids;
}

async function readMedia(item: Source, budget: { left: number }, signal: AbortSignal, request: typeof fetch) {
  const url = new URL(item.url);
  if (url.protocol !== 'https:' || !cdn.has(url.hostname) || url.port || url.username || url.password
      || url.hash || !budget.left) return;
  const res = await request(url, { signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.body) return;
  const reader = res.body.getReader();
  const parts: Buffer[] = [];
  try {
    if (!res.ok || Number(res.headers.get('content-length')) > budget.left) return;
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts);
      if (value.byteLength > budget.left) { budget.left = 0; return; }
      budget.left -= value.byteLength;
      parts.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function convert(type: Source['type'], data: Buffer, rawDigest: string, maxSlices: number): Promise<MediaPart[] | undefined> {
  const head = data.toString('latin1', 0, 12);
  if (type === 'image') {
    if (!/^(?:\xff\xd8\xff|\x89PNG\r\n\x1a\n|GIF8[79]a|RIFF[\s\S]{4}WEBP)/.test(head)) return;
    const { default: sharp } = await import('sharp');
    // 多帧 GIF 均匀抽 4 帧拼成 512×512 2×2 网格图，避免首帧黑屏/反转误判；异常或少于 3 帧回退首帧。
    if (/^GIF8[79]a/.test(head)) {
      try {
        const gifMeta = await sharp(data, { limitInputPixels: 24_000_000, pages: 1, failOn: 'none' }).metadata();
        const pages = Math.max(1, gifMeta.pages ?? 1);
        if (pages >= 3 && pages <= 256) {
          const indices = [0, Math.floor((pages - 1) / 3), Math.floor(((pages - 1) * 2) / 3), pages - 1];
          const frameCache = new Map<number, Buffer>();
          const frames: Buffer[] = [];
          for (const page of indices) {
            let buf = frameCache.get(page);
            if (!buf) {
              buf = await sharp(data, { page, limitInputPixels: 24_000_000, failOn: 'none' })
                .resize(256, 256, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
                .flatten({ background: '#ffffff' })
                .png()
                .toBuffer();
              frameCache.set(page, buf);
            }
            frames.push(buf);
          }
          const grid = await sharp({
            create: { width: 512, height: 512, channels: 3, background: { r: 255, g: 255, b: 255 } },
          })
            .composite([
              { input: frames[0], left: 0, top: 0 },
              { input: frames[1], left: 256, top: 0 },
              { input: frames[2], left: 0, top: 256 },
              { input: frames[3], left: 256, top: 256 },
              { input: gifGridOverlaySvg(512), left: 0, top: 0 },
            ])
            .jpeg({ quality: 80 })
            .toBuffer();
          return [{ mime: 'image/jpeg', bytes: grid, digest: `${rawDigest}#gif4`, animatedGrid: true }];
        }
      } catch {
        // 回退到首帧静态缩放
      }
    }
    // 普通图等比缩至 1024px，长截图按 2–4 段纵向切片保字迹清晰。
    const image = sharp(data, { limitInputPixels: 24_000_000, pages: 1, failOn: 'error' });
    const info = await image.metadata();
    if (!info.width || !info.height || Math.max(info.width, info.height) > 12_000) return;
    const rotated = (info.orientation ?? 1) >= 5 && (info.orientation ?? 1) <= 8;
    const orientedW = rotated ? info.height : info.width;
    const orientedH = rotated ? info.width : info.height;
    const sliceCap = Math.max(1, Math.min(MAX_TALL_SLICES, Math.floor(maxSlices)));
    const isTall = sliceCap >= 2 && orientedH > MAX_IMAGE_EDGE && (orientedH / orientedW) >= TALL_ASPECT_RATIO;

    if (!isTall) {
      const bytes = await image.autoOrient().resize(MAX_IMAGE_EDGE, MAX_IMAGE_EDGE, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).jpeg({ quality: 78 }).toBuffer();
      return [{ mime: 'image/jpeg', bytes, digest: rawDigest }];
    }

    const prepared = await image
      .autoOrient()
      .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE * sliceCap, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .png()
      .toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = prepared.info;
    if (h <= MAX_IMAGE_EDGE || h / w < TALL_ASPECT_RATIO) {
      const bytes = await sharp(prepared.data).jpeg({ quality: 78 }).toBuffer();
      return [{ mime: 'image/jpeg', bytes, digest: rawDigest }];
    }

    const count = Math.min(sliceCap, Math.max(2, Math.ceil(h / MAX_IMAGE_EDGE)));
    const step = Math.ceil(h / count);
    const parts: MediaPart[] = [];
    for (let idx = 0; idx < count; idx++) {
      const baseTop = idx * step;
      if (baseTop >= h) break;
      const top = idx === 0 ? 0 : Math.max(0, baseTop - TALL_OVERLAP_PX);
      const nextBottom = idx === count - 1 ? h : Math.min(h, (idx + 1) * step);
      const height = Math.min(MAX_IMAGE_EDGE, Math.max(1, nextBottom - top));
      const clampedHeight = Math.min(height, h - top);
      const bytes = await sharp(prepared.data)
        .extract({ left: 0, top, width: w, height: clampedHeight })
        .jpeg({ quality: 82 })
        .toBuffer();
      parts.push({ mime: 'image/jpeg', bytes, digest: `${rawDigest}#s${idx + 1}` });
    }
    return parts.length ? parts : undefined;
  }
  if (type === 'record') {
    if (head.startsWith('OggS')) return [{ mime: 'audio/ogg', bytes: data, digest: rawDigest }];
    if (head.startsWith('fLaC')) return [{ mime: 'audio/flac', bytes: data, digest: rawDigest }];
    if (head.startsWith('RIFF') && head.endsWith('WAVE')) return [{ mime: 'audio/wav', bytes: data, digest: rawDigest }];
    if (/^(?:ID3|\xff[\xfb\xf3\xf2])/.test(head)) return [{ mime: 'audio/mpeg', bytes: data, digest: rawDigest }];
  }
  if (type === 'video' && head.slice(4, 8) === 'ftyp' && /^(isom|iso[2-6]|mp4[12]|avc1|M4V )/.test(head.slice(8))) {
    return [{ mime: 'video/mp4', bytes: data, digest: rawDigest }];
  }
  if (type === 'file' && head.startsWith('%PDF-')) return [{ mime: 'application/pdf', bytes: data, digest: rawDigest }];
}

export interface RawMediaCaptureEntry {
  rawBytes: Buffer;
}

export type FullSlotImageResult =
  | { ok: true; bytes: Uint8Array; mime: 'image/png'; width: number; height: number }
  | { ok: false; errorCode: 'slot_missing_or_failed' | 'animated_unsupported' | 'oversize_or_invalid'; reason: string };

export interface AttachmentOptions {
  scope?: string;
  cache?: MediaCache;
  request?: typeof fetch;
  /** Optional turn-local raw byte capture map (url -> Buffer) to reuse the single download. */
  captureUrls?: ReadonlySet<string>;
  capturedRawByUrl?: Map<string, RawMediaCaptureEntry>;
  sharedByteBudget?: { left: number };
}

/** 仅在合格唤醒时并行下载与转码，支持长图切片与按 scope 短时缓存，严守 4 附件 / 10 MB 总上限。 */
export async function attachments(
  rows: readonly Line[],
  model: Pick<ModelFacts, 'accepts'>,
  cancel: AbortSignal,
  requestOrOpts: typeof fetch | AttachmentOptions = fetch,
): Promise<BlobInput[]> {
  const opts: AttachmentOptions = typeof requestOrOpts === 'function' ? { request: requestOrOpts } : requestOrOpts;
  const { scope = '', cache, request = fetch } = opts;
  const list = candidates(rows);
  if (!list.length || cancel.aborted) return [];
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(5_000)]);
  const now = Date.now();
  // 单张长图最多切 4 段，多附件同框时自动收敛每张长图切片上限以给其他近期附件留位。
  const perImageSliceCap = list.length === 1 ? MAX_TALL_SLICES : list.length === 2 ? 3 : 2;

  const results: Array<{ ref: string; parts: MediaPart[] } | undefined> = new Array(list.length);
  const fetchOne = async (item: Candidate, budget: { left: number }) => {
    if (signal.aborted) return;
    try {
      if (item.type === 'image' && !model.accepts('image/jpeg')) return;
      if (cache && scope) {
        const hit = cache.get(scope, item.type, item.url, now);
        if (hit) {
          if (hit.rawBytes > budget.left || !hit.parts.length || !hit.parts.every(p => model.accepts(p.mime))) return;
          budget.left -= hit.rawBytes;
          return { ref: item.ref, parts: hit.parts };
        }
      }
      if (!budget.left) return;
      const data = await readMedia(item, budget, AbortSignal.any([signal, AbortSignal.timeout(2_500)]), request);
      if (!data?.length || signal.aborted) return;
      if (item.type === 'image' && opts.captureUrls?.has(item.url) && opts.capturedRawByUrl) {
        opts.capturedRawByUrl.set(item.url, { rawBytes: data });
      }
      const digest = createHash('sha256').update(data).digest('hex');
      const parts = await convert(item.type, data, digest, perImageSliceCap);
      if (!parts?.length || !parts.every(p => model.accepts(p.mime)) || signal.aborted) return;
      if (cache && scope) {
        cache.set(scope, item.type, item.url, { parts, rawBytes: data.length }, now);
      }
      return { ref: item.ref, parts };
    } catch {
      return;
    }
  };

  // 所有附件共享同一份 10MB 字节预算，防止 4 张并发大图吃满 40MB 内存。
  const sharedBudget = opts.sharedByteBudget ?? { left: MAX_BYTES };
  const imageJobs: Promise<void>[] = [];
  const otherIndices: number[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item.type === 'image') {
      imageJobs.push(fetchOne(item, sharedBudget).then(res => { results[i] = res; }));
    } else {
      otherIndices.push(i);
    }
  }
  const otherJob = (async () => {
    for (const i of otherIndices) {
      if (signal.aborted || !sharedBudget.left) break;
      results[i] = await fetchOne(list[i], sharedBudget);
    }
  })();
  await Promise.all([...imageJobs, otherJob]);

  if (cancel.aborted) return [];
  const blobs: BlobInput[] = [];
  const seen = new Set<string>();
  let remaining = MAX_BYTES;
  for (const item of results) {
    if (!item || blobs.length >= MAX_ATTACHMENTS) continue;
    const total = item.parts.length;
    for (let idx = 0; idx < total; idx++) {
      if (blobs.length >= MAX_ATTACHMENTS) break;
      const part = item.parts[idx];
      if (seen.has(part.digest) || part.bytes.length > remaining) continue;
      seen.add(part.digest);
      remaining -= part.bytes.length;
      const fallbackText = part.animatedGrid
        ? `来自${item.ref}（单张GIF动图2×2四帧抽帧拼图：4格是同一动图按时间①左上→②右上→③左下→④右下抽取的连续画面，不是4张图或4次动作）`
        : total > 1
          ? `来自${item.ref}（长图第${idx + 1}/${total}段）`
          : `来自${item.ref}`;
      blobs.push({ mime: part.mime, bytes: part.bytes, fallbackText });
    }
  }
  return blobs;
}

/**
 * On-demand full-frame oriented PNG reader for a verified message image slot.
 * Reuses bytes captured in the current turn, never returns tall-image slices or animated GIF grids,
 * and enforces the same HTTPS/CDN allowlist, magic header, pixel cap, and 10 MB turn budget.
 */
export async function readFullImageForSlot(params: {
  url: string;
  capturedRawByUrl: Map<string, RawMediaCaptureEntry>;
  budget: { left: number };
  signal: AbortSignal;
  request?: typeof fetch;
}): Promise<FullSlotImageResult> {
  const { url, capturedRawByUrl, budget, signal, request = fetch } = params;
  if (!url) {
    return { ok: false, errorCode: 'slot_missing_or_failed', reason: '图片缺少有效下载地址' };
  }
  let raw = capturedRawByUrl.get(url)?.rawBytes;
  if (!raw) {
    if (signal.aborted) {
      return { ok: false, errorCode: 'slot_missing_or_failed', reason: '读取已取消' };
    }
    if (!budget.left) {
      return { ok: false, errorCode: 'oversize_or_invalid', reason: '本轮图片总大小超过 10 MB 上限，请精简后重发' };
    }
    let downloaded: Buffer | undefined;
    try {
      const dlSignal = AbortSignal.any([signal, AbortSignal.timeout(2_500)]);
      downloaded = await readMedia({ part: 0, type: 'image', url }, budget, dlSignal, request);
    } catch {
      return { ok: false, errorCode: 'slot_missing_or_failed', reason: '图片下载失败或超时' };
    }
    if (!downloaded?.length) {
      if (!budget.left) {
        return { ok: false, errorCode: 'oversize_or_invalid', reason: '本轮图片总大小超过 10 MB 上限，请精简后重发' };
      }
      return { ok: false, errorCode: 'slot_missing_or_failed', reason: '图片无法下载或来源不受允许' };
    }
    raw = downloaded;
    capturedRawByUrl.set(url, { rawBytes: raw });
  }
  const head = raw.toString('latin1', 0, 12);
  if (!/^(?:\xff\xd8\xff|\x89PNG\r\n\x1a\n|GIF8[79]a|RIFF[\s\S]{4}WEBP)/.test(head)) {
    return { ok: false, errorCode: 'slot_missing_or_failed', reason: '图片格式无效或内容已损坏' };
  }
  try {
    const { default: sharp } = await import('sharp');
    const image = sharp(raw, { limitInputPixels: 24_000_000, pages: 1, failOn: 'error' });
    const meta = await image.metadata();
    if ((meta.pages ?? 1) > 1) {
      return { ok: false, errorCode: 'animated_unsupported', reason: '动图不支持作为参考图，请改用静态图片' };
    }
    if (!meta.width || !meta.height || Math.max(meta.width, meta.height) > 12_000) {
      return { ok: false, errorCode: 'oversize_or_invalid', reason: '图片尺寸超出允许上限' };
    }
    const png = await image.autoOrient().png().toBuffer({ resolveWithObject: true });
    return {
      ok: true,
      bytes: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength),
      mime: 'image/png',
      width: png.info.width,
      height: png.info.height,
    };
  } catch {
    return { ok: false, errorCode: 'slot_missing_or_failed', reason: '图片解码失败或内容已损坏' };
  }
}
