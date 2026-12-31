import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { attachments, MediaCache, readFullImageForSlot } from '../src/media.ts';
import { normalize, normalizePrivate, type Line } from '../src/normalize.ts';
import { resolveTurnImageSlotSource } from '../src/world.ts';

async function makeMarkerPng(
  width: number,
  height: number,
  rgb: { r: number; g: number; b: number },
  markerRgb?: { r: number; g: number; b: number },
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 4, background: { ...rgb, alpha: 1 } },
  });
  if (!markerRgb) return base.png().toBuffer();
  const patch = await sharp({
    create: {
      width: Math.max(4, Math.floor(width / 4)),
      height: Math.max(4, Math.floor(height / 4)),
      channels: 4,
      background: { ...markerRgb, alpha: 1 },
    },
  }).png().toBuffer();
  return base.composite([{ input: patch, left: 0, top: 0 }]).png().toBuffer();
}

async function makeAnimatedGif(): Promise<Buffer> {
  // 2-frame GIF via sharp create raw vertical strip with pageHeight
  const f1 = await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).raw().toBuffer();
  const f2 = await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } } }).raw().toBuffer();
  const stacked = Buffer.concat([f1, f2]);
  return sharp(stacked, { raw: { width: 16, height: 32, channels: 4, pageHeight: 16 } }).gif({ delay: [100, 100], loop: 0 }).toBuffer();
}

describe('QQ ordinary image slot numbering and single-source resolution', () => {
  it('numbers ONLY ordinary images 1..4 in raw segment order and ignores non-images and protocol stickers', () => {
    const event = {
      post_type: 'message',
      message_type: 'group',
      group_id: 10001,
      self_id: 99999,
      user_id: 20002,
      message_id: 5001,
      time: 1700000000,
      sender: { user_id: 20002, nickname: 'Tester' },
      message: [
        { type: 'at', data: { qq: '99999' } },
        { type: 'text', data: { text: '图1角色 图2服装 图3画风 ' } },
        { type: 'image', data: { url: 'https://gchat.qpic.cn/sticker1.png', sub_type: 1 } },
        { type: 'image', data: { url: 'https://gchat.qpic.cn/sticker2.png', emoji_id: 'EMO_123' } },
        { type: 'record', data: { url: 'https://gchat.qpic.cn/audio.ogg' } },
        { type: 'video', data: { url: 'https://gchat.qpic.cn/video.mp4' } },
        { type: 'file', data: { url: 'https://gchat.qpic.cn/doc.pdf' } },
        { type: 'image', data: { url: 'https://gchat.qpic.cn/img1.png', sub_type: 0 } },
        { type: 'text', data: { text: ' ' } },
        { type: 'image', data: {} }, // missing URL STILL occupies slot 2!
        { type: 'image', data: { url: 'https://gchat.qpic.cn/img3.png' } },
      ],
    };
    const line = normalize(event, '10001', '99999', 'cat');
    expect(line).toBeDefined();
    expect(line!.totalOrdinaryImages).toBe(3);
    expect(line!.imageSlots).toEqual([
      { slot: 1, url: 'https://gchat.qpic.cn/img1.png' },
      { slot: 2, url: '' },
      { slot: 3, url: 'https://gchat.qpic.cn/img3.png' },
    ]);
  });

  it('tracks ordinary images in DM normalizePrivate and preserves slots even after >900 chars of text', () => {
    const dm = normalizePrivate({
      post_type: 'message',
      message_type: 'private',
      self_id: 99999,
      user_id: 20002,
      message_id: 6001,
      time: 1700000000,
      sender: { user_id: 20002, nickname: 'Friend' },
      message: [
        { type: 'text', data: { text: 'a'.repeat(1200) } },
        { type: 'image', data: { url: 'https://c2cpicdw.qpic.cn/dm1.png' } },
        { type: 'image', data: { url: 'https://c2cpicdw.qpic.cn/dm2.png', sub_type: 7 } }, // sticker
        { type: 'image', data: { url: 'https://c2cpicdw.qpic.cn/dm3.png' } },
      ],
    }, '20002', '99999');
    expect(dm).toBeDefined();
    expect(dm!.totalOrdinaryImages).toBe(2);
    expect(dm!.imageSlots).toEqual([
      { slot: 1, url: 'https://c2cpicdw.qpic.cn/dm1.png' },
      { slot: 2, url: 'https://c2cpicdw.qpic.cn/dm3.png' },
    ]);
  });

  it('flags >4 images and upstream truncation without guessing slots', () => {
    const fiveImgs = normalize({
      post_type: 'message',
      message_type: 'group',
      group_id: 10001,
      self_id: 99999,
      user_id: 20002,
      message_id: 5002,
      time: 1700000000,
      message: [1, 2, 3, 4, 5].map(i => ({ type: 'image', data: { url: `https://gchat.qpic.cn/i${i}.png` } })),
    }, '10001', '99999');
    expect(fiveImgs!.totalOrdinaryImages).toBe(5);
    expect(fiveImgs!.imageSlots).toHaveLength(4);
    const overRes = resolveTurnImageSlotSource({
      isAmbient: false,
      rawLine: fiveImgs!,
      linkedLines: [fiveImgs!],
      findQuotedLine: () => ({}),
    });
    expect(overRes.status).toBe('too_many_images');

    const truncated = normalize({
      post_type: 'message',
      message_type: 'group',
      group_id: 10001,
      self_id: 99999,
      user_id: 20002,
      message_id: 5003,
      time: 1700000000,
      truncated: true,
      message: [{ type: 'image', data: { url: 'https://gchat.qpic.cn/t1.png' } }],
    }, '10001', '99999');
    expect(truncated!.imageSlotsTruncated).toBe(true);
    const truncRes = resolveTurnImageSlotSource({
      isAmbient: false,
      rawLine: truncated!,
      linkedLines: [truncated!],
      findQuotedLine: () => ({}),
    });
    expect(truncRes.status).toBe('source_truncated');
  });

  it('enforces the full single-source table (current, direct quote, mixed, multi-message, indirect, recalled, ambient, forward)', () => {
    const imgLine: Line = {
      id: '10', atMs: 1000, sender: '20002', label: 'A', parts: ['[图片]'], called: false, mention: false, intact: false,
      totalOrdinaryImages: 3,
      imageSlots: [
        { slot: 1, url: 'https://gchat.qpic.cn/1.png' },
        { slot: 2, url: 'https://gchat.qpic.cn/2.png' },
        { slot: 3, url: 'https://gchat.qpic.cn/3.png' },
      ],
    };
    const textOnlyReply: Line = {
      id: '11', atMs: 2000, sender: '20002', label: 'A', parts: ['@你', '画图'], called: true, mention: true, reply: '10', intact: true,
    };
    const mixedReplyImg: Line = {
      ...textOnlyReply, id: '12', totalOrdinaryImages: 1, imageSlots: [{ slot: 1, url: 'https://gchat.qpic.cn/new.png' }],
    };
    const emptyMsg: Line = {
      id: '13', atMs: 1500, sender: '20002', label: 'A', parts: ['hi'], called: false, mention: false, intact: true, reply: '10',
    };
    const forwardMsg: Line = {
      id: '14', atMs: 2500, sender: '20002', label: 'A', parts: ['[转发]'], called: true, mention: true, intact: false,
      forwards: [{ part: 0, id: 'fwd1' }],
    };

    // Valid direct quote
    expect(resolveTurnImageSlotSource({
      isAmbient: false, rawLine: textOnlyReply, linkedLines: [textOnlyReply], findQuotedLine: () => ({ line: imgLine, permitted: true }),
    })).toMatchObject({ status: 'ready', sourceKind: 'quoted', sourceMsgId: '10', totalSlots: 3 });

    // Mixed reply + new image
    expect(resolveTurnImageSlotSource({
      isAmbient: false, rawLine: mixedReplyImg, linkedLines: [mixedReplyImg], findQuotedLine: () => ({ line: imgLine, permitted: true }),
    }).status).toBe('mixed_reply_and_image');

    // Multi-message split in linked burst
    const splitA: Line = { id: '20', atMs: 1000, sender: '20002', label: 'A', parts: ['[图片]'], called: false, mention: false, intact: false, totalOrdinaryImages: 1 };
    const splitB: Line = { id: '21', atMs: 1100, sender: '20002', label: 'A', parts: ['[图片]'], called: true, mention: true, intact: false, totalOrdinaryImages: 1 };
    expect(resolveTurnImageSlotSource({
      isAmbient: false, rawLine: splitB, linkedLines: [splitA, splitB], findQuotedLine: () => ({}),
    }).status).toBe('multi_message');

    // Indirect quote (quoting a text message that itself replies to an image)
    expect(resolveTurnImageSlotSource({
      isAmbient: false, rawLine: { ...textOnlyReply, reply: '13' }, linkedLines: [textOnlyReply], findQuotedLine: () => ({ line: emptyMsg, permitted: true }),
    }).status).toBe('indirect_or_empty_quote');

    // Recalled / forbidden quote
    expect(resolveTurnImageSlotSource({
      isAmbient: false, rawLine: textOnlyReply, linkedLines: [textOnlyReply], findQuotedLine: () => ({ recalled: true }),
    }).status).toBe('quote_unavailable');
    expect(resolveTurnImageSlotSource({
      isAmbient: false, rawLine: textOnlyReply, linkedLines: [textOnlyReply], findQuotedLine: () => ({ line: imgLine, permitted: false }),
    }).status).toBe('quote_unavailable');

    // Ambient turn disallowed
    expect(resolveTurnImageSlotSource({
      isAmbient: true, rawLine: imgLine, linkedLines: [imgLine], findQuotedLine: () => ({}),
    }).status).toBe('ambient_disallowed');

    // Forward disallowed
    expect(resolveTurnImageSlotSource({
      isAmbient: false, rawLine: forwardMsg, linkedLines: [forwardMsg], findQuotedLine: () => ({}),
    }).status).toBe('unsupported_combo');
  });

  it('captures raw bytes during out-of-order 3->1->2 downloads, preserves full tall image, handles duplicates, and rejects animated GIF', async () => {
    const img1Tall = await makeMarkerPng(400, 1200, { r: 220, g: 20, b: 20 }, { r: 255, g: 255, b: 0 });
    const img2Green = await makeMarkerPng(128, 128, { r: 20, g: 220, b: 20 });
    const img3Blue = await makeMarkerPng(128, 128, { r: 20, g: 20, b: 220 });
    const animGif = await makeAnimatedGif();

    const u1 = 'https://gchat.qpic.cn/slot1_tall.png';
    const u2 = 'https://gchat.qpic.cn/slot2_green.png';
    const u3 = 'https://gchat.qpic.cn/slot3_blue.png';
    const uGif = 'https://gchat.qpic.cn/slot_anim.gif';

    const hitCounts = new Map<string, number>();
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      hitCounts.set(url, (hitCounts.get(url) ?? 0) + 1);
      // Force completion order: 3 -> 1 -> 2
      if (url === u1) { await new Promise(r => setTimeout(r, 30)); return new Response(new Uint8Array(img1Tall), { status: 200 }); }
      if (url === u2) { await new Promise(r => setTimeout(r, 60)); return new Response(new Uint8Array(img2Green), { status: 200 }); }
      if (url === u3) { await new Promise(r => setTimeout(r, 5)); return new Response(new Uint8Array(img3Blue), { status: 200 }); }
      if (url === uGif) { return new Response(new Uint8Array(animGif), { status: 200 }); }
      return new Response('not found', { status: 404 });
    };

    const row = normalize({
      post_type: 'message',
      message_type: 'group',
      group_id: 10001,
      self_id: 99999,
      user_id: 20002,
      message_id: 7001,
      time: 1700000000,
      message: [
        { type: 'image', data: { url: u1 } },
        { type: 'image', data: { url: u2 } },
        { type: 'image', data: { url: u3 } },
      ],
    }, '10001', '99999')!;

    const captured = new Map<string, { rawBytes: Buffer }>();
    const budget = { left: 10_000_000 };
    const cache = new MediaCache();
    await attachments([row], { accepts: (m) => m === 'image/jpeg' }, new AbortController().signal, {
      scope: 'g1',
      cache,
      request: fakeFetch,
      captureUrls: new Set([u1, u2, u3]),
      capturedRawByUrl: captured,
      sharedByteBudget: budget,
    });

    // Slot 1 tall image must return FULL 400x1200 frame (NOT a slice!) and reuse single download
    const r1 = await readFullImageForSlot({ url: u1, capturedRawByUrl: captured, budget, signal: new AbortController().signal, request: fakeFetch });
    const r3 = await readFullImageForSlot({ url: u3, capturedRawByUrl: captured, budget, signal: new AbortController().signal, request: fakeFetch });
    expect(r1.ok && r1.width === 400 && r1.height === 1200).toBe(true);
    expect(r3.ok && r3.width === 128 && r3.height === 128).toBe(true);
    // Re-reading same URL reuses memory with zero extra HTTP fetches
    expect(hitCounts.get(u1)).toBe(1);
    expect(hitCounts.get(u2)).toBe(1);
    expect(hitCounts.get(u3)).toBe(1);

    // Animated GIF must be rejected instead of 2x2 grid
    const rGif = await readFullImageForSlot({ url: uGif, capturedRawByUrl: new Map(), budget, signal: new AbortController().signal, request: fakeFetch });
    expect(rGif.ok).toBe(false);
    if (!rGif.ok) expect(rGif.errorCode).toBe('animated_unsupported');
  });
});
