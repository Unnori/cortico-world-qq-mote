import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { EchoBook } from '../src/echo.ts';
import { attachments, candidates, MAX_BYTES } from '../src/media.ts';
import { normalize, wakeReason, type Line } from '../src/normalize.ts';
import { SceneBuffer } from '../src/scene.ts';

const now = Date.parse('2026-12-13T04:00:00Z');
const event = (id: number, message: unknown[]) => ({
  group_id: 88, self_id: 99, message_type: 'group', post_type: 'message', time: now / 1000 - 20 + id,
  message_id: id, user_id: 33, message,
});
const pic = (id: number, type = 'image') => ({ type, data: { url: `https://multimedia.nt.qq.com.cn/${id}?key=PRIVATE` } });
const line = (id: number, type = 'image') => normalize(event(id, [pic(id, type)]), '88', '99')!;
const request = (id: number, quote?: number) => normalize(event(id, [
  ...(quote ? [{ type: 'reply', data: { id: String(quote) } }] : []), { type: 'at', data: { qq: '99' } },
]), '88', '99')!;
const model = { accepts: (mime: string) => mime === 'image/jpeg' || mime === 'application/pdf' };
const media = (rows: Line[], fetcher: typeof fetch) => attachments(rows, model, new AbortController().signal, fetcher);

it('preserves time-ordered DM attachment priority and old placeholders', () => {
  const b = new SceneBuffer('Asia/Shanghai', {}, 'dm');
  for (const id of [4, 2, 3, 1, 5, 6]) b.accept(line(id), now);
  for (const [trigger, expected] of [
    [request(7, 1), ['m1#1', 'm6#1', 'm5#1', 'm4#1']],
    [request(8), ['m6#1', 'm5#1', 'm4#1', 'm3#1']],
    [request(9, 7), ['m6#1', 'm5#1', 'm4#1', 'm3#1']],
  ] as const) {
    b.accept(trigger, now);
    const view = b.snapshot(trigger, 'dm', 'turn', 'scope', now, b.before(trigger), { kind: 'dm' })!;
    expect(candidates(view.rows).map(c => c.ref)).toEqual(expected);
    expect(view.text.match(/\[图片\]/g)).toHaveLength(6);
    expect(JSON.stringify([view.scene, view.text])).not.toContain('PRIVATE');
  }
});

it('pins the correct group image by ID in receive order and does not re-upload an old quote', () => {
  const b = new SceneBuffer('Asia/Shanghai');
  for (const id of [4, 2, 3, 1, 5, 6]) b.accept(line(id), now);
  for (const trigger of [request(7, 1), request(8), request(9, 7)]) {
    b.accept(trigger, now);
    trigger.groupContext = { linked: new Set([trigger.id]) };
    const view = b.snapshot(trigger, 'mention', 'turn', 'scope', now)!;
    const selected = candidates(view.rows);
    if (trigger.id === '7') {
      expect(view.scene.lines.at(-1)?.replyTo).toBe('m4');
      expect(selected).toMatchObject([{ ref: 'm4#1', url: pic(1).data.url }]);
    } else expect(selected).toEqual([]);
    expect(view.text.match(/\[图片\]/g)).toHaveLength(6);
    expect(JSON.stringify([view.scene, view.text])).not.toContain('PRIVATE');
  }
});

it('retains a directly quoted picture after a long caption and counts missing attachments for the reference', () => {
  const buffer = new SceneBuffer('Asia/Shanghai');
  const source = normalize(event(1, [{ type: 'image', data: {} },
    { type: 'text', data: { text: '字'.repeat(350) } }, pic(2)]), '88', '99')!;
  const trigger = request(3, 1);
  buffer.accept(source, now);
  buffer.accept(trigger, now);
  const view = buffer.snapshot(trigger, 'mention', 'turn', 'scope', now)!;
  expect(view.text).toContain('[截断][图片]');
  expect(candidates(view.rows).map(item => item.ref)).toEqual(['m1#2']);
});

it('caps both advertised and actual aggregate bytes, even for a stream with no length', async () => {
  const pdf = (size: number) => {
    const buf = new Uint8Array(size);
    buf.set(Buffer.from('%PDF-1.5'));
    return buf;
  };
  const rows = [line(1, 'file'), line(2, 'file'), line(3, 'file')];
  for (const plus of [0, 1]) {
    let i = 0;
    const result = await media(rows, async () => new Response(pdf(++i === 1 ? 6_000_000 : 4_000_000 + plus)));
    expect(i).toBe(2);
    expect(result.reduce((n, v) => n + ('bytes' in v ? v.bytes.length : 0), 0)).toBe(plus ? 6_000_000 : MAX_BYTES);
  }
  expect(await media(rows.slice(0, 1), async () => new Response(pdf(16), {
    headers: { 'Content-Length': String(MAX_BYTES + 1) },
  }))).toEqual([]);
});

it('checks the model, CDN, file signatures and pixels, flattens GIF, scales down and deduplicates', async () => {
  const source = sharp({ create: { width: 2048, height: 256, channels: 3, background: '#369' } });
  const gif = await source.gif().toBuffer();
  const files = [gif, gif, Buffer.from('<html>no</html>'), await source.resize(12001, 1).png().toBuffer()];
  const load = vi.fn(async () => new Response(new Uint8Array(files.shift()!)));
  const rows = Array.from({ length: 12 }, (_, i) => line(i + 1));
  const result = await media(rows, load);
  expect(load).toHaveBeenCalledTimes(4);
  expect(result).toHaveLength(1);
  const first = result[0];
  if (!('bytes' in first)) throw Error('missing bytes');
  expect(await sharp(first.bytes).metadata()).toMatchObject({ format: 'jpeg', width: 1024, height: 128 });
  const controller = new AbortController();
  await attachments(rows, { accepts: () => false }, controller.signal, load);
  for (const url of ['http://gchat.qpic.cn/', 'file:///local', 'https://gchat.qpic.cn.other/', 'https://127.0.0.1/']) {
    await media([{ ...line(1), media: [{ type: 'image', url, part: 0 }] }], load);
  }
  controller.abort();
  expect(await attachments(rows, model, controller.signal, load)).toEqual([]);
  expect(load).toHaveBeenCalledTimes(4);
});

it('distinguishes unconfirmed and confirmed echoes from independent shared-account context after restart', () => {
  const root = mkdtempSync(join(tmpdir(), 'qqmote-'));
  const scope = 'a'.repeat(32);
  try {
    const stamp = Math.floor(Date.now() / 1000);
    const row = { ...event(1, [{ type: 'text', data: { text: '早上好' } }, pic(1)]),
      post_type: 'message_sent', user_id: 99, time: stamp };
    const shared = normalize(row, '88', '99', '早上好', '小雨')!;
    expect(shared.label).toBe('小雨');
    expect(wakeReason({ ...shared, mention: true, reply: '4' }, true, new Set(['4']))).toBeUndefined();
    const book = new EchoBook(root, scope);
    book.mark('早上好', stamp * 1000);
    expect(book.matches(shared)).toBe(true);
    book.mark('早上好', stamp * 1000, '1');
    const next = new EchoBook(root, scope);
    expect(next.matches({ ...shared, parts: ['不同文本'] })).toBe(true);
    expect(next.matches({ ...shared, id: '2' })).toBe(false);
    expect(readFileSync(join(root, 'qqmote', 'echo', `${scope}.json`), 'utf8')).not.toContain('早上好');
    expect(new EchoBook(root, 'b'.repeat(32)).matches(shared)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('retains recent images within 15 lines / 10 min, prunes older memes unless quoted, and isolates MediaCache per scope', async () => {
  const { MediaCache } = await import('../src/media.ts');
  const b = new SceneBuffer('Asia/Shanghai');
  const mid = normalize(event(1, [pic(1)]), '88', '99')!;
  mid.atMs = now - 5 * 60_000;
  b.accept(mid, now);
  for (let i = 2; i <= 9; i++) b.accept(normalize(event(i, [{ type: 'text', data: { text: `chat-${i}` } }]), '88', '99')!, now);
  const triggerMid = request(10);
  b.accept(triggerMid, now);
  const viewMid = b.snapshot(triggerMid, 'mention', 'turn-mid', 'scope', now)!;
  expect(candidates(viewMid.rows).map(c => c.ref)).toEqual(['m1#1']);

  const stale = new SceneBuffer('Asia/Shanghai');
  const old = normalize(event(1, [pic(1)]), '88', '99')!;
  old.atMs = now - 12 * 60_000;
  stale.accept(old, now);
  for (let i = 2; i <= 18; i++) stale.accept(normalize(event(i, [{ type: 'text', data: { text: `chat-${i}` } }]), '88', '99')!, now);
  const trigger = request(19);
  stale.accept(trigger, now);
  const view = stale.snapshot(trigger, 'mention', 'turn', 'scope', now)!;
  expect(candidates(view.rows)).toEqual([]);

  // Quoting the old image explicitly still pins it.
  const quotedTrigger = request(20, 1);
  stale.accept(quotedTrigger, now);
  const quotedView = stale.snapshot(quotedTrigger, 'mention', 'turn2', 'scope', now)!;
  expect(candidates(quotedView.rows).map(c => c.ref)).toEqual(['m1#1']);

  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123' } }).png().toBuffer();
  const cache = new MediaCache();
  const load = vi.fn(async () => new Response(new Uint8Array(png)));
  const fresh = [line(20)];
  const a1 = await attachments(fresh, model, new AbortController().signal, { scope: 's1', cache, request: load });
  const a2 = await attachments(fresh, model, new AbortController().signal, { scope: 's1', cache, request: load });
  const b1 = await attachments(fresh, model, new AbortController().signal, { scope: 's2', cache, request: load });
  expect(a1).toHaveLength(1);
  expect(a2).toHaveLength(1);
  expect(b1).toHaveLength(1);
  expect(load).toHaveBeenCalledTimes(2);
});

it('slices tall screenshots into crisp <=1024px vertical segments, caches slices, and respects MAX_ATTACHMENTS=4', async () => {
  const { MediaCache, MAX_ATTACHMENTS } = await import('../src/media.ts');
  const tallPng = await sharp({ create: { width: 800, height: 3000, channels: 3, background: '#246' } }).png().toBuffer();
  const normalPng = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#642' } }).png().toBuffer();

  // Single tall screenshot (800x3000, ratio 3.75) -> 3 crisp vertical JPEG slices, cached across turns
  const cache = new MediaCache();
  const loadTall = vi.fn(async () => new Response(new Uint8Array(tallPng)));
  const rowsSingle = [line(30)];
  const first = await attachments(rowsSingle, model, new AbortController().signal, { scope: 'tall-s', cache, request: loadTall });
  expect(first).toHaveLength(3);
  expect(first.map(b => b.fallbackText)).toEqual([
    '来自m1#1（长图第1/3段）',
    '来自m1#1（长图第2/3段）',
    '来自m1#1（长图第3/3段）',
  ]);
  for (const blob of first) {
    if (!('bytes' in blob)) throw Error('missing bytes');
    const meta = await sharp(blob.bytes).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(800);
    expect(meta.height).toBeLessThanOrEqual(1024);
  }
  const second = await attachments(rowsSingle, model, new AbortController().signal, { scope: 'tall-s', cache, request: loadTall });
  expect(second).toHaveLength(3);
  expect(loadTall).toHaveBeenCalledTimes(1);

  // Tall image + 2 distinct normal images in same scene -> total emitted blobs strictly capped at MAX_ATTACHMENTS (4)
  const normalPng2 = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#264' } }).png().toBuffer();
  const queueFiles = [tallPng, normalPng, normalPng2];
  const loadMixed = vi.fn(async () => new Response(new Uint8Array(queueFiles.shift()!)));
  const mixed = await attachments([line(31), line(32), line(33)], model, new AbortController().signal, loadMixed);
  expect(mixed.length).toBeLessThanOrEqual(MAX_ATTACHMENTS);
  expect(mixed.length).toBe(4);
});
