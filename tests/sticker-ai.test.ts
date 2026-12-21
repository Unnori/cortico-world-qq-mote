import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import definition from '../src/index.ts';
import { STICKERS_AUTO_TAG_DEFAULTS, STICKERS_STEAL_DEFAULTS } from '../src/config.ts';
import { decodeQqNtFileIdSha1, extractQqFileId, normalize } from '../src/normalize.ts';
import { isAllowedVisionApiUrl } from '../src/signature.ts';
import {
  hasJpegExif, inspectPhysicalGate, isProtocolSticker, prepareStickerForVision,
  STEAL_MAX_GIF_BYTES, StickerAutoTagger, StickerStealer,
} from '../src/sticker-ai.ts';
import { pickSticker, StickerLibrary } from '../src/stickers.ts';
import { replyTool } from '../src/tools.ts';
import {
  compareRgb32, computeRgb32, computeVisualFingerprint, isVisualStage1Match,
  isVisualStage2Duplicate, parseHex64,
} from '../src/visual-hash.ts';
import { QQMoteWorld } from '../src/world.ts';

const dirs: string[] = [];
const openLibs: StickerLibrary[] = [];
function openLib(botDir: string): StickerLibrary {
  const lib = new StickerLibrary(botDir);
  openLibs.push(lib);
  return lib;
}
afterEach(() => {
  for (const lib of openLibs.splice(0)) lib.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function makeBotDir(): { botDir: string; stickersDir: string } {
  const botDir = mkdtempSync(join(tmpdir(), 'qqmote-sticker-ai-'));
  dirs.push(botDir);
  const stickersDir = join(botDir, 'worlds', 'qqmote', 'stickers');
  mkdirSync(stickersDir, { recursive: true });
  return { botDir, stickersDir };
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** 生成满足物理三闸（>=5KB，无 EXIF，方图）的真 PNG 像素图，通过 seed 保证不同内容哈希。 */
async function makeNoisyPng(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let x = (seed * 2654435761) >>> 0;
  for (let i = 0; i < raw.length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    raw[i] = (x >>> 24) & 0xff;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
}

/** 生成无 EXIF 的真 JPEG（>=5KB）。 */
async function makeCleanJpeg(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let x = (seed * 2246822519) >>> 0;
  for (let i = 0; i < raw.length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    raw[i] = (x >>> 24) & 0xff;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
}

/** 往合法 JPEG SOI 后注入 APP1 Exif 段，模拟手机原图/手机截屏。 */
function injectExifApp1(jpeg: Buffer): Buffer {
  const exifPayload = Buffer.from('Exif\0\0MM\x00\x2a\x00\x00\x00\x08\x00\x00', 'binary');
  const app1 = Buffer.alloc(4 + exifPayload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(exifPayload.length + 2, 2);
  exifPayload.copy(app1, 4);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

/** 生成多帧真动图 GIF（6 帧不同纯色方块，64x64）。 */
async function makeAnimatedGif(frames = 6, size = 64): Promise<Buffer> {
  const raw = Buffer.alloc(size * size * frames * 3);
  for (let f = 0; f < frames; f++) {
    const r = (f * 45) % 256;
    const g = (80 + f * 30) % 256;
    const b = (200 - f * 25 + 256) % 256;
    const start = f * size * size * 3;
    for (let i = 0; i < size * size; i++) {
      raw[start + i * 3] = r;
      raw[start + i * 3 + 1] = g;
      raw[start + i * 3 + 2] = b;
    }
  }
  return sharp(raw, { raw: { width: size, height: size * frames, channels: 3, pageHeight: size } })
    .gif({ delay: Array.from({ length: frames }, () => 100) })
    .toBuffer();
}

describe('Phase 1: stickers.sqlite 4-state store, desc weighting, LRU & tone safety', () => {
  it('auto-migrates legacy index.json to stickers.sqlite, ranks desc over tags, blocks rude tone, rotates 8-item ring, and protects manual tags on auto-tag', async () => {
    const { botDir, stickersDir } = makeBotDir();
    const imgA = await makeNoisyPng(120, 120, 1);
    const imgB = await makeNoisyPng(120, 120, 2);
    const imgC = await makeNoisyPng(120, 120, 3);
    const imgD = await makeNoisyPng(120, 120, 4);
    writeFileSync(join(stickersDir, 'a.png'), imgA);
    writeFileSync(join(stickersDir, 'b.png'), imgB);
    writeFileSync(join(stickersDir, 'c.png'), imgC);
    writeFileSync(join(stickersDir, 'd.png'), imgD);

    // 预置旧版 v2 index.json，随后通过 scan() 自动迁移进 stickers.sqlite
    writeFileSync(join(stickersDir, 'index.json'), JSON.stringify({
      schema: 2,
      items: [{ file: 'a.png', sha256: sha256(imgA), mime: 'image/png', tags: ['开心', '手写标签'] }],
    }));

    const lib = openLib(botDir);
    const scanRes = lib.scan();
    expect(scanRes.total).toBe(4);
    expect(existsSync(join(stickersDir, 'stickers.sqlite'))).toBe(true);

    let list = lib.list({}, {});
    expect(list.storage).toBe('sqlite');
    expect(list.items.find(i => i.file === 'a.png')?.tags).toEqual(['开心', '手写标签']);

    // a.png 写入 desc（权重 5）；b.png 写入普通自定义标签（权重 3）；c.png 设为 rude；d.png 设为 pinned
    let rev = list.revision;
    rev = lib.save(rev, 'a.png', { tags: ['开心', '手写标签'], desc: '橘猫吃三文鱼大笑', tone: 'cute' }).revision;
    rev = lib.save(rev, 'b.png', { tags: ['开心', '三文鱼'], desc: '普通点头', tone: 'neutral' }).revision;
    rev = lib.save(rev, 'c.png', { tags: ['开心', '三文鱼'], cues: ['三文鱼'], desc: '翻白眼骂人', tone: 'rude' }).revision;
    rev = lib.save(rev, 'd.png', { tags: ['开心'], desc: '日常笑脸', tone: 'cute', pinned: true }).revision;

    // 1) rude 即使 cues 命中也默认排除；desc 命中（权重 5）优先于自定义标签（权重 3）
    const pickSalmon = pickSticker(botDir, '开心', '今晚吃三文鱼好开心');
    expect(pickSalmon?.digest).toBe(sha256(imgA));
    expect(pickSalmon?.digest).not.toBe(sha256(imgC));

    // 2) 8 图去重环：把 a.png、b.png 放进 recent 后，只剩 d.png（c.png 被 rude 过滤）
    const pickRing = pickSticker(botDir, '开心', '今晚吃三文鱼', [sha256(imgA), sha256(imgB)]);
    expect(pickRing?.digest).toBe(sha256(imgD));

    // 3) recordUsed 写入 use_count 与 last_used_at
    lib.recordUsed(sha256(imgA), 1_700_000_000_000);
    const afterUse = lib.list({}, {}).items.find(i => i.file === 'a.png')!;
    expect(afterUse.useCount).toBe(1);
    expect(afterUse.lastUsedAt).toBe(1_700_000_000_000);

    // 4) applyAutoTags 默认护手写（onlyFilled）：a.png 保留手写标签不覆盖，但无 tags 的图或 overwrite:true 可更新；tone:nsfw 自动拉黑
    const applied = lib.applyAutoTags([
      { file: 'a.png', moods: ['震惊'], tags: ['新词'], cues: ['台词'], desc: '不应覆盖', avoid: '别发', tone: 'cute' },
      { file: 'b.png', moods: ['开心'], tags: ['覆盖词'], cues: [], desc: '新描述', avoid: '严肃时别发', tone: 'nsfw' },
    ], { overwrite: false });
    expect(applied.updated).toBe(1);
    expect(applied.blocked).toBe(1);

    const afterAuto = lib.list({}, {});
    const itemA = afterAuto.items.find(i => i.file === 'a.png')!;
    expect(itemA.tags).toEqual(['开心', '手写标签']); // 手写标签被保护
    expect(itemA.desc).toBe('橘猫吃三文鱼大笑');       // 已有 desc 被保护
    expect(itemA.avoid).toBe('别发');                  // 空字段 avoid 被补全
    expect(afterAuto.blockedCount).toBe(1);
    expect(afterAuto.blockedHashCount).toBe(1);
    expect(lib.checkStealKnown({ sha256: sha256(imgB) })).toEqual({ action: 'blocked' });

    // 手动解封 promote 恢复入库并移除黑名单
    const blockedList = lib.list({ status: 'blocked' }, {});
    expect(blockedList.items.map(i => i.file)).toEqual(['b.png']);
    const promoted = lib.promote(blockedList.revision, ['b.png']);
    expect(promoted.promoted).toBe(1);
    expect(lib.checkStealKnown({ sha256: sha256(imgB) }).action).toBe('seen');
  });
});

describe('Phase 1: Vision preprocessing (static 256px & animated GIF 2x2 contact sheet)', () => {
  it('compresses static PNG to <=256px JPEG and renders multi-frame GIF into 320x320 2x2 JPEG contact sheet', async () => {
    const bigStatic = await makeNoisyPng(420, 360, 10);
    const staticPrep = await prepareStickerForVision(bigStatic, 'image/png');
    expect(staticPrep.animated).toBe(false);
    expect(staticPrep.mime).toBe('image/jpeg');
    const staticMeta = await sharp(Buffer.from(staticPrep.base64, 'base64')).metadata();
    expect(staticMeta.format).toBe('jpeg');
    expect(Math.max(staticMeta.width ?? 0, staticMeta.height ?? 0)).toBeLessThanOrEqual(256);

    const animGif = await makeAnimatedGif(6, 64);
    const gifMeta = await sharp(animGif, { animated: true }).metadata();
    expect(gifMeta.pages).toBe(6);

    const animPrep = await prepareStickerForVision(animGif, 'image/gif');
    expect(animPrep.animated).toBe(true);
    expect(animPrep.mime).toBe('image/jpeg');
    const sheetMeta = await sharp(Buffer.from(animPrep.base64, 'base64')).metadata();
    expect(sheetMeta.format).toBe('jpeg');
    expect(sheetMeta.width).toBe(320);
    expect(sheetMeta.height).toBe(320);
  });
});

describe('Phase 1: Dual-source StickerAutoTagger (active mote-fork + custom OpenAI vision + SSRF + circuit breaker)', () => {
  it('validates custom vision API URLs against SSRF while allowing public HTTPS and explicit loopback', () => {
    expect(isAllowedVisionApiUrl('https://api.siliconflow.cn/v1')).toBe(true);
    expect(isAllowedVisionApiUrl('https://open.bigmodel.cn/api/paas/v4/chat/completions')).toBe(true);
    expect(isAllowedVisionApiUrl('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isAllowedVisionApiUrl('http://localhost:8000/v1')).toBe(true);
    expect(isAllowedVisionApiUrl('http://[::1]:11434/v1')).toBe(true);

    expect(isAllowedVisionApiUrl('http://api.example.com/v1')).toBe(false);
    expect(isAllowedVisionApiUrl('https://user:pass@api.example.com/v1')).toBe(false);
    expect(isAllowedVisionApiUrl('https://192.168.1.5/v1')).toBe(false);
    expect(isAllowedVisionApiUrl('https://10.0.0.2/v1')).toBe(false);
    expect(isAllowedVisionApiUrl('https://169.254.169.254/latest')).toBe(false);
    expect(isAllowedVisionApiUrl('file:///etc/passwd')).toBe(false);
  });

  it('batches static + GIF via active mote-fork op:tag-stickers and supports standalone custom OpenAI-compatible vision endpoint', async () => {
    const { botDir, stickersDir } = makeBotDir();
    writeFileSync(join(stickersDir, 'static.png'), await makeNoisyPng(128, 128, 21));
    writeFileSync(join(stickersDir, 'move.gif'), await makeAnimatedGif(5, 64));
    const lib = openLib(botDir);
    lib.scan();

    // 1) Active mote-fork 模式
    const forkCalls: Array<Record<string, unknown>> = [];
    const mockHost = {
      modelFacts: { accepts: (m: string) => m.startsWith('image/') },
      cognition: {
        async request(req: { brief: string }) {
          const parsed = JSON.parse(req.brief) as Record<string, unknown>;
          forkCalls.push(parsed);
          const reqItems = (parsed.items as Array<{ n: number; animated: boolean }>) ?? [];
          return {
            text: JSON.stringify({
              v: 2,
              ok: true,
              model: 'active-vlm',
              items: reqItems.map(it => it.animated
                ? { n: it.n, moods: ['玩梗'], tags: ['鬼畜', '摇摆'], cues: [], desc: '连续四帧摇摆动图', avoid: '严肃话题别发', tone: 'neutral' }
                : { n: it.n, moods: ['开心'], tags: ['猫猫', '表情包'], cues: ['早安'], desc: '小猫招手打招呼', avoid: '', tone: 'cute' }),
            }),
          };
        },
      },
    } as unknown as WorldHost;

    const activeTagger = new StickerAutoTagger({
      botDir,
      stickers: lib,
      getAutoTagConfig: () => ({ provider: 'active', apiBaseUrl: '', model: '', batchSize: 5 }),
      getVisionKey: () => undefined,
      getHost: () => mockHost,
      hasForkCognition: () => true,
    });

    const activeStatus = await activeTagger.runBlocking({ mode: 'untagged' });
    expect(activeStatus).toMatchObject({ running: false, source: 'active', model: 'active-vlm', total: 2, processed: 2, succeeded: 2, failed: 0 });
    expect(forkCalls).toHaveLength(1);
    expect(forkCalls[0].op).toBe('tag-stickers');
    const sentItems = forkCalls[0].items as Array<{ n: number; animated: boolean }>;
    expect(sentItems.some(i => i.animated === true)).toBe(true);
    expect(sentItems.some(i => i.animated === false)).toBe(true);

    const listedAfterActive = lib.list({}, {}).items;
    expect(listedAfterActive.find(i => i.file === 'static.png')).toMatchObject({
      tags: ['开心', '猫猫'],
      cues: ['早安'],
      desc: '小猫招手打招呼',
      tone: 'cute',
    });
    expect(listedAfterActive.find(i => i.file === 'move.gif')).toMatchObject({
      tags: ['玩梗', '鬼畜', '摇摆'],
      desc: '连续四帧摇摆动图',
      avoid: '严肃话题别发',
    });

    // 2) 独立低价 OpenAI 兼容视觉接口模式（带 Bearer key + Markdown JSON 围栏解析）
    const customRequests: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
    const customTagger = new StickerAutoTagger({
      botDir,
      stickers: lib,
      getAutoTagConfig: () => ({
        provider: 'custom',
        apiBaseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5-vl-7b',
        batchSize: 5,
      }),
      getVisionKey: () => 'sk-test-lowcost-key',
      getHost: () => undefined,
      hasForkCognition: () => false,
      fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        customRequests.push({
          url: String(input),
          auth: headers.get('authorization'),
          body: JSON.parse(String(init?.body ?? '{}')),
        });
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: '```json\n{"items":[{"n":1,"moods":["撒娇"],"tags":["重识猫猫"],"cues":["抱抱"],"desc":"覆盖后新描述","avoid":"别乱发","tone":"cute"}]}\n```',
            },
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    });

    const customStatus = await customTagger.runBlocking({ mode: 'single', file: 'static.png', overwrite: true });
    expect(customStatus).toMatchObject({ running: false, source: 'custom', model: 'qwen2.5-vl-7b', succeeded: 1, failed: 0 });
    expect(customRequests).toHaveLength(1);
    expect(customRequests[0].url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(customRequests[0].auth).toBe('Bearer sk-test-lowcost-key');
    expect(lib.list({}, {}).items.find(i => i.file === 'static.png')).toMatchObject({
      tags: ['撒娇', '重识猫猫'],
      desc: '覆盖后新描述',
    });
  });

  it('trips circuit breaker after 3 consecutive failures and hard-stops immediately on HTTP 401', async () => {
    const { botDir, stickersDir } = makeBotDir();
    for (let i = 1; i <= 4; i++) {
      writeFileSync(join(stickersDir, `s${i}.png`), await makeNoisyPng(100, 100, 50 + i));
    }
    const lib = openLib(botDir);
    lib.scan();

    let serverCalls = 0;
    const tagger500 = new StickerAutoTagger({
      botDir,
      stickers: lib,
      getAutoTagConfig: () => ({ provider: 'custom', apiBaseUrl: 'http://127.0.0.1:11434/v1', model: 'm1', batchSize: 1 }),
      getVisionKey: () => 'k',
      getHost: () => undefined,
      hasForkCognition: () => false,
      retryDelaysMs: [0],
      fetcher: (async () => {
        serverCalls++;
        return new Response('upstream error', { status: 500 });
      }) as typeof fetch,
    });

    const st500 = await tagger500.runBlocking({ mode: 'untagged' });
    expect(serverCalls).toBe(6); // 每批自动重试 1 次（共 2 次），连续失败 3 批即熔断，不消耗第 4 批
    expect(st500).toMatchObject({ total: 4, processed: 3, failed: 3, running: false });

    let authCalls = 0;
    const tagger401 = new StickerAutoTagger({
      botDir,
      stickers: lib,
      getAutoTagConfig: () => ({ provider: 'custom', apiBaseUrl: 'http://127.0.0.1:11434/v1', model: 'm1', batchSize: 1 }),
      getVisionKey: () => 'bad-key',
      getHost: () => undefined,
      hasForkCognition: () => false,
      fetcher: (async () => {
        authCalls++;
        return new Response('unauthorized', { status: 401 });
      }) as typeof fetch,
    });
    const st401 = await tagger401.runBlocking({ mode: 'untagged' });
    expect(authCalls).toBe(1); // 401 立刻硬熔断
    expect(st401).toMatchObject({ total: 4, processed: 1, failed: 1, running: false });
  });
});

describe('Phase 2: Protocol-only gate, physical 3-gate, exact SHA-256 stealer & auto-promote', () => {
  it('enforces protocol-only trigger and physical 3-gate (rejects normal photos, EXIF JPEGs, screenshots, WebP, tiny/huge files)', async () => {
    // 1) normalize 提取 sub_type / emoji_id / file_id，纯协议判据不信 summary 文本
    const normalPhoto = normalize({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 2001, message_id: 3001, time: Math.floor(Date.now() / 1000),
      sender: { card: '群友甲' },
      message: [{
        type: 'image',
        data: {
          url: 'https://multimedia.nt.qq.com.cn/download?fileid=PHOTO_01',
          sub_type: 0,
          summary: '[动画表情]', // 故意伪造 summary
        },
      }],
    }, '1001', '90001', '');
    expect(normalPhoto?.media?.[0]).toMatchObject({ subType: 0, fileId: 'PHOTO_01' });
    expect(isProtocolSticker(normalPhoto!.media![0])).toBe(false);

    const realSticker = normalize({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 2001, message_id: 3002, time: Math.floor(Date.now() / 1000),
      sender: { card: '群友甲' },
      message: [{
        type: 'image',
        data: {
          url: 'https://gchat.qpic.cn/gchatpic_new/123456/0-0-0123456789abcdef0123456789abcdef/0?term=2',
          sub_type: 1,
          emoji_id: 'emo_777',
        },
      }],
    }, '1001', '90001', '');
    expect(realSticker?.media?.[0]).toMatchObject({ subType: 1, emojiId: 'emo_777', fileId: '0123456789abcdef0123456789abcdef' });
    expect(isProtocolSticker(realSticker!.media![0])).toBe(true);

    // 2) 物理三闸
    const tinyPng = await makeNoisyPng(16, 16, 1);
    expect(await inspectPhysicalGate(tinyPng)).toEqual({ ok: false, reason: 'too-small' });

    const cleanJpg = await makeCleanJpeg(200, 200, 2);
    expect(cleanJpg.length).toBeGreaterThanOrEqual(5 * 1024);
    expect(hasJpegExif(cleanJpg)).toBe(false);
    expect(await inspectPhysicalGate(cleanJpg)).toMatchObject({ ok: true, mime: 'image/jpeg', width: 200, height: 200 });

    const exifJpg = injectExifApp1(cleanJpg);
    expect(hasJpegExif(exifJpg)).toBe(true);
    expect(await inspectPhysicalGate(exifJpg)).toEqual({ ok: false, reason: 'exif-photo' });

    const tallScreenshot = await makeNoisyPng(240, 500, 3); // aspect = 2.08 > 1.8
    expect(await inspectPhysicalGate(tallScreenshot)).toEqual({ ok: false, reason: 'aspect-too-wide' });

    const oversizedBytes = await makeNoisyPng(1100, 1100, 4);
    expect(await inspectPhysicalGate(oversizedBytes)).toEqual({ ok: false, reason: 'too-large' });

    // 生成体积在 5KB-2MB 之间但边长超过 1024px 的合法图片，精准触发 edge-too-large
    const oversizedEdge = await sharp({
      create: { width: 1100, height: 1100, channels: 3, background: { r: 220, g: 180, b: 240 } },
    }).jpeg({ quality: 85 }).toBuffer();
    expect(oversizedEdge.length).toBeGreaterThanOrEqual(5 * 1024);
    expect(oversizedEdge.length).toBeLessThan(2 * 1024 * 1024);
    expect(await inspectPhysicalGate(oversizedEdge)).toEqual({ ok: false, reason: 'edge-too-large' });

    const webpBuf = await sharp(cleanJpg).webp({ quality: 90 }).toBuffer();
    const paddedWebp = Buffer.concat([webpBuf, Buffer.alloc(6000)]);
    expect(await inspectPhysicalGate(paddedWebp)).toEqual({ ok: false, reason: 'unsupported-mime' });
  });

  it('stays off by default, deduplicates by file_id + exact SHA-256 without false collapse, blocks permanently, rolls overflow to trash, and auto-promotes safe repeated stickers', async () => {
    const { botDir, stickersDir } = makeBotDir();
    const lib = openLib(botDir);

    const meme1 = await makeNoisyPng(180, 180, 101);
    const meme2 = await makeNoisyPng(180, 180, 102); // 同尺寸不同配字/内容，绝不误并
    const meme3 = await makeNoisyPng(180, 180, 103);
    const nsfwMeme = await makeNoisyPng(180, 180, 104);
    const urlMap = new Map<string, Buffer>([
      ['https://multimedia.nt.qq.com.cn/download?fileid=FID_1', meme1],
      ['https://multimedia.nt.qq.com.cn/download?fileid=FID_2', meme2],
      ['https://multimedia.nt.qq.com.cn/download?fileid=FID_3', meme3],
      ['https://multimedia.nt.qq.com.cn/download?fileid=FID_NSFW', nsfwMeme],
    ]);
    let fetches = 0;
    const mockFetcher = (async (input: string | URL | Request) => {
      fetches++;
      const buf = urlMap.get(String(input));
      if (!buf) return new Response('not found', { status: 404 });
      return new Response(new Uint8Array(buf), { status: 200, headers: { 'content-length': String(buf.length) } });
    }) as typeof fetch;

    let stealCfg = { enabled: false, maxCandidates: 2, minSeenToDownload: 1, autoPromoteMinSeen: 0 };
    let nextTagTone: 'cute' | 'nsfw' = 'cute';
    const tagger = new StickerAutoTagger({
      botDir,
      stickers: lib,
      getAutoTagConfig: () => ({ provider: 'custom', apiBaseUrl: 'http://127.0.0.1:11434/v1', model: 'vlm', batchSize: 1 }),
      getVisionKey: () => 'k',
      getHost: () => undefined,
      hasForkCognition: () => false,
      fetcher: (async () => new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              items: [{
                n: 1, moods: ['开心'], tags: ['猫猫'], cues: [], desc: '偷图自动识别', avoid: '', tone: nextTagTone,
              }],
            }),
          },
        }],
      }), { status: 200 })) as typeof fetch,
    });

    const stealer = new StickerStealer(lib, tagger, () => stealCfg, mockFetcher);
    const makeLine = (id: string, fileId: string, subType = 1) => ({
      id, sender: 'u1', label: '群友', atMs: Date.now(), parts: ['[图片]'],
      media: [{ type: 'image' as const, part: 0, url: `https://multimedia.nt.qq.com.cn/download?fileid=${fileId}`, subType, fileId }],
      called: false, bot: false, mention: false, intact: false,
    });

    const waitIdle = async (cond: () => boolean) => {
      const end = Date.now() + 3000;
      while (Date.now() < end) {
        if (cond()) return;
        await new Promise(r => setTimeout(r, 20));
      }
    };

    // 1) 默认关闭：完全不下载
    stealer.observe('scope_g1', makeLine('m0', 'FID_1'));
    await new Promise(r => setTimeout(r, 40));
    expect(fetches).toBe(0);

    // 2) 开启后：同尺寸两张不同图各自入 candidate 池；同 file_id 第二次不重下且 seenCount=2
    stealCfg = { enabled: true, maxCandidates: 2, minSeenToDownload: 1, autoPromoteMinSeen: 0 };
    stealer.observe('scope_g1', makeLine('m1', 'FID_1'));
    await waitIdle(() => lib.list({ status: 'candidate' }, {}).candidateCount === 1);
    expect(fetches).toBe(1);

    stealer.observe('scope_g1', makeLine('m1b', 'FID_1'));
    await new Promise(r => setTimeout(r, 40));
    expect(fetches).toBe(1); // file_id 命中免下载
    expect(lib.list({ status: 'candidate' }, {}).items[0].seenCount).toBe(2);

    stealer.observe('scope_g1', makeLine('m2', 'FID_2'));
    await waitIdle(() => lib.list({ status: 'candidate' }, {}).candidateCount === 2);
    expect(fetches).toBe(2); // 两张不同图都保留

    // 3) 超过 maxCandidates=2 时最老候选自动滚入 trash，emptyTrash 清理文件与记录
    stealer.observe('scope_g1', makeLine('m3', 'FID_3'));
    await waitIdle(() => lib.list({ status: 'trash' }, {}).trashCount === 1);
    const trashList = lib.list({ status: 'trash' }, {});
    const trashedFile = trashList.items[0].file;
    expect(existsSync(join(stickersDir, ...trashedFile.split('/')))).toBe(true);
    const emptied = lib.emptyTrash(trashList.revision);
    expect(emptied.removed).toBe(1);
    expect(existsSync(join(stickersDir, ...trashedFile.split('/')))).toBe(false);

    // 4) 拉黑偷图候选：删盘 + 永驻 blocked_hashes，再出现绝不重下
    const candList = lib.list({ status: 'candidate' }, {});
    const targetToBlock = candList.items.find(i => i.sha256 === sha256(meme2))!;
    lib.block(candList.revision, [targetToBlock.file], 'manual');
    expect(existsSync(join(stickersDir, ...targetToBlock.file.split('/')))).toBe(false);
    const fetchesBeforeBlocked = fetches;
    stealer.observe('scope_g1', makeLine('m2_again', 'FID_2'));
    await new Promise(r => setTimeout(r, 40));
    expect(fetches).toBe(fetchesBeforeBlocked);

    // 5) 开启 autoPromoteMinSeen=2：二次见到安全图自动识图并转正入 library；NSFW 图自动封禁删盘
    stealCfg = { enabled: true, maxCandidates: 5, minSeenToDownload: 1, autoPromoteMinSeen: 2 };
    nextTagTone = 'cute';
    stealer.observe('scope_g1', makeLine('m3_again', 'FID_3'));
    await waitIdle(() => lib.list({}, {}).total === 1 && !tagger.status().running);
    expect(lib.list({}, {}).items[0]).toMatchObject({ status: 'library', desc: '偷图自动识别', tone: 'cute' });
    expect(pickSticker(botDir, '开心', '你好')?.digest).toBe(sha256(meme3));

    nextTagTone = 'nsfw';
    stealer.observe('scope_g1', makeLine('m4a', 'FID_NSFW'));
    await waitIdle(() => lib.list({ status: 'candidate' }, {}).items.some(i => i.sha256 === sha256(nsfwMeme)));
    stealer.observe('scope_g1', makeLine('m4b', 'FID_NSFW'));
    await waitIdle(() => lib.checkStealKnown({ sha256: sha256(nsfwMeme) }).action === 'blocked' && !tagger.status().running);
    expect(lib.list({}, {}).total).toBe(1); // NSFW 绝未混入正式库

    // 6) 一键清空候选池：删除全部 candidate 文件与记录，不动正式图库与黑名单
    stealCfg = { enabled: true, maxCandidates: 5, minSeenToDownload: 1, autoPromoteMinSeen: 0 };
    const extra1 = await makeNoisyPng(180, 180, 201);
    const extra2 = await makeNoisyPng(180, 180, 202);
    urlMap.set('https://multimedia.nt.qq.com.cn/download?fileid=CLEAR_1', extra1);
    urlMap.set('https://multimedia.nt.qq.com.cn/download?fileid=CLEAR_2', extra2);
    stealer.observe('scope_g1', makeLine('mc1', 'CLEAR_1'));
    stealer.observe('scope_g1', makeLine('mc2', 'CLEAR_2'));
    await waitIdle(() => lib.list({ status: 'candidate' }, {}).candidateCount === 2);
    const beforeClear = lib.list({ status: 'candidate' }, {});
    const clearedFile = beforeClear.items[0].file;
    expect(existsSync(join(stickersDir, ...clearedFile.split('/')))).toBe(true);
    const cleared = lib.clearCandidates(beforeClear.revision);
    expect(cleared.removed).toBe(2);
    expect(lib.list({ status: 'candidate' }, {}).candidateCount).toBe(0);
    expect(lib.list({}, {}).total).toBe(1); // 正式库不受影响
    expect(lib.checkStealKnown({ sha256: sha256(extra1) }).action).toBe('new'); // 清空不写入永久黑名单
    expect(existsSync(join(stickersDir, ...clearedFile.split('/')))).toBe(false);
    stealer.stop();
  });

  it('enforces default minSeenToDownload=3, rate caps, group allowlist, tiered size limits, and 2-stage local visual dedup without collapsing series stickers', async () => {
    const { botDir, stickersDir } = makeBotDir();
    const lib = openLib(botDir);

    // 构造清晰图案 PNG（>5KB）及其 QQ 二次压缩 JPEG 副本（同画不同哈希），以及同轮廓不同配色系列图
    const makePatternPng = async (variant: 'catA' | 'catB'): Promise<Buffer> => {
      const w = 240;
      const h = 240;
      const raw = Buffer.alloc(w * h * 3);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 3;
          const dx = x - 120;
          const dy = y - 120;
          const dist = Math.hypot(dx, dy);
          if (dist > 102) {
            raw[idx] = 248; raw[idx + 1] = 248; raw[idx + 2] = 248;
          } else if (dist > 90) {
            raw[idx] = 40; raw[idx + 1] = 40; raw[idx + 2] = 48;
          } else if (variant === 'catA') {
            raw[idx] = x < 120 ? 235 : 70;
            raw[idx + 1] = y < 120 ? 110 : 185;
            raw[idx + 2] = ((x * 7 + y * 5) & 0x7f) + 60;
          } else {
            raw[idx] = x < 120 ? 55 : 230;
            raw[idx + 1] = y < 120 ? 210 : 75;
            raw[idx + 2] = ((x * 3 + y * 11) & 0x7f) + 90;
          }
        }
      }
      return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
    };

    const basePng = await makePatternPng('catA');
    const recompressedJpg = await sharp(basePng).resize(228, 228).jpeg({ quality: 88 }).toBuffer();
    const seriesPng = await makePatternPng('catB');
    const extraPng = await makeNoisyPng(160, 160, 303);
    expect(sha256(basePng)).not.toBe(sha256(recompressedJpg));
    expect(basePng.length).toBeGreaterThanOrEqual(5 * 1024);
    expect(recompressedJpg.length).toBeGreaterThanOrEqual(5 * 1024);

    // 1) 两阶段视觉算法验证：重压图两闸全过，同轮廓不同色系列图不误合并
    const fpBase = await computeVisualFingerprint(basePng);
    const fpRecomp = await computeVisualFingerprint(recompressedJpg);
    expect(isVisualStage1Match(
      parseHex64(fpBase.dhash)!, parseHex64(fpBase.phash)!,
      parseHex64(fpRecomp.dhash)!, parseHex64(fpRecomp.phash)!,
    )).toBe(true);
    const rgbBase = await computeRgb32(basePng);
    const rgbRecomp = await computeRgb32(recompressedJpg);
    const rgbSeries = await computeRgb32(seriesPng);
    expect(isVisualStage2Duplicate(rgbBase, rgbRecomp)).toBe(true);
    expect(compareRgb32(rgbBase, rgbSeries).mae).toBeGreaterThan(20);
    expect(isVisualStage2Duplicate(rgbBase, rgbSeries)).toBe(false);

    // 2) 分级体积上限验证：静图超 maxStaticBytes 拒收，同体积 GIF 在 maxGifBytes 内放行
    const bigStaticPng = await makeNoisyPng(420, 420, 404); // ~520KB 原始噪点 PNG
    expect(bigStaticPng.length).toBeGreaterThan(512 * 1024);
    expect(await inspectPhysicalGate(bigStaticPng, { maxStaticBytes: 512 * 1024, maxGifBytes: 800 * 1024 }))
      .toEqual({ ok: false, reason: 'too-large' });
    const noisyGifRaw = Buffer.alloc(100 * 100 * 2 * 3);
    let gx = 0x12345678;
    for (let i = 0; i < noisyGifRaw.length; i++) {
      gx = (Math.imul(gx, 1664525) + 1013904223) >>> 0;
      noisyGifRaw[i] = (gx >>> 24) & 0xff;
    }
    const animGif = await sharp(noisyGifRaw, { raw: { width: 100, height: 200, channels: 3, pageHeight: 100 } })
      .gif({ delay: [100, 100] })
      .toBuffer();
    expect(animGif.length).toBeGreaterThan(8 * 1024);
    expect(await inspectPhysicalGate(animGif, { maxStaticBytes: 8 * 1024, maxGifBytes: 800 * 1024 }))
      .toMatchObject({ ok: true, mime: 'image/gif' });

    // 预置一张既有库图（无预存 dhash/phash，同时验证懒回填持久化）
    writeFileSync(join(stickersDir, 'base.png'), basePng);
    lib.scan();

    const urlMap = new Map<string, Buffer>([
      ['https://multimedia.nt.qq.com.cn/download?fileid=RECOMP', recompressedJpg],
      ['https://multimedia.nt.qq.com.cn/download?fileid=SERIES', seriesPng],
      ['https://multimedia.nt.qq.com.cn/download?fileid=EXTRA', extraPng],
    ]);
    let fetches = 0;
    const mockFetcher = (async (input: string | URL | Request) => {
      fetches++;
      const buf = urlMap.get(String(input));
      if (!buf) return new Response('not found', { status: 404 });
      return new Response(new Uint8Array(buf), { status: 200, headers: { 'content-length': String(buf.length) } });
    }) as typeof fetch;

    const stealCfg = {
      enabled: true,
      maxCandidates: 50,
      minSeenToDownload: 3,
      maxPerGroupPerHour: 1,
      maxPerDay: 40,
      maxStaticKb: 512,
      maxGifKb: 800,
      groups: '1001',
      autoPromoteMinSeen: 0,
    };
    const tagger = new StickerAutoTagger({
      botDir,
      stickers: lib,
      getAutoTagConfig: () => ({ provider: 'active', apiBaseUrl: '', model: '', batchSize: 1 }),
      getVisionKey: () => undefined,
      getHost: () => undefined,
      hasForkCognition: () => false,
    });
    const stealer = new StickerStealer(lib, tagger, () => stealCfg, mockFetcher);
    const makeLine = (id: string, fileId: string) => ({
      id, sender: 'u1', label: '群友', atMs: Date.now(), parts: ['[图片]'],
      media: [{ type: 'image' as const, part: 0, url: `https://multimedia.nt.qq.com.cn/download?fileid=${fileId}`, subType: 1, fileId }],
      called: false, bot: false, mention: false, intact: false,
    });
    const waitIdle = async (cond: () => boolean) => {
      const end = Date.now() + 3000;
      while (Date.now() < end) {
        if (cond()) return;
        await new Promise(r => setTimeout(r, 20));
      }
    };

    // 3) 非白名单群 9999 完全不下载
    for (let i = 0; i < 4; i++) stealer.observe('scope_g9999', makeLine(`g9_${i}`, 'SERIES'), '9999');
    await new Promise(r => setTimeout(r, 40));
    expect(fetches).toBe(0);

    // 4) 白名单群 1001：第 1、2 次见到 RECOMP 均不下载，第 3 次触发下载并命中视觉去重（合入 base.png seenCount++，不新增候选文件）
    stealer.observe('scope_g1', makeLine('r1', 'RECOMP'), '1001');
    stealer.observe('scope_g1', makeLine('r2', 'RECOMP'), '1001');
    await new Promise(r => setTimeout(r, 40));
    expect(fetches).toBe(0);

    stealer.observe('scope_g1', makeLine('r3', 'RECOMP'), '1001');
    await waitIdle(() => fetches === 1 && (lib.list({}, {}).items.find(i => i.file === 'base.png')?.seenCount ?? 0) >= 2);
    expect(lib.list({ status: 'candidate' }, {}).candidateCount).toBe(0);
    expect(lib.list({}, {}).items.find(i => i.file === 'base.png')?.seenCount).toBe(2);

    // 5) 系列图 SERIES 出现 3 次后成功下载入候选池（initialSeenCount = 3），绝不被 base.png 误合并
    stealer.observe('scope_g1', makeLine('s1', 'SERIES'), '1001');
    stealer.observe('scope_g1', makeLine('s2', 'SERIES'), '1001');
    stealer.observe('scope_g1', makeLine('s3', 'SERIES'), '1001');
    await waitIdle(() => lib.list({ status: 'candidate' }, {}).candidateCount === 1);
    expect(lib.list({ status: 'candidate' }, {}).items[0].seenCount).toBe(3);

    // 6) 单群每小时上限 maxPerGroupPerHour=1 已消耗：同群新图 EXTRA 即使出现 3 次也被限流不下载
    const fetchesBeforeCap = fetches;
    stealer.observe('scope_g1', makeLine('e1', 'EXTRA'), '1001');
    stealer.observe('scope_g1', makeLine('e2', 'EXTRA'), '1001');
    stealer.observe('scope_g1', makeLine('e3', 'EXTRA'), '1001');
    await new Promise(r => setTimeout(r, 50));
    expect(fetches).toBe(fetchesBeforeCap);
    stealer.stop();
  });
});

interface MockOneBot {
  url: string;
  sent: Array<{ action: string; params: Record<string, unknown> }>;
  sockets: Set<WebSocket>;
  push(frame: Record<string, unknown>): void;
  close(): Promise<void>;
}

async function startMockOneBot(selfId = 90001): Promise<MockOneBot> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => wss.once('listening', resolve));
  const address = wss.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  let seq = 9000;
  const bot: MockOneBot = {
    url: `ws://127.0.0.1:${port}`,
    sent: [],
    sockets: new Set(),
    push(frame) {
      const payload = JSON.stringify(frame);
      for (const ws of bot.sockets) if (ws.readyState === ws.OPEN) ws.send(payload);
    },
    close: () => new Promise(resolve => {
      for (const ws of bot.sockets) ws.terminate();
      wss.close(() => resolve());
    }),
  };
  wss.on('connection', ws => {
    bot.sockets.add(ws);
    ws.on('close', () => bot.sockets.delete(ws));
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: selfId }, echo: frame.echo }));
      } else if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ group_id: 1001, group_name: '表情测试群' }], echo: frame.echo }));
      } else if (frame.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: frame.echo }));
      } else if (frame.action === 'send_group_msg' || frame.action === 'send_private_msg') {
        bot.sent.push({ action: frame.action, params: frame.params });
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
      }
    });
  });
  return bot;
}

describe('Phase 1 E2E: separate animated sticker bubble, daily cap, and hot-switch back to inline', () => {
  it('sends text first and standalone sub_type:1 animated bubble second in separate mode, enforces daily cap, and hot-switches to inline', async () => {
    const scratchDir = mkdtempSync(join(tmpdir(), 'qqmote-e2e-sticker-'));
    dirs.push(scratchDir);
    const bot = await startMockOneBot(90001);
    const ctx = fakeWorldContext(definition, { scratchDir });

    // 预置一张合法已标贴纸
    const stickersDir = join(ctx.botDir, 'worlds', 'qqmote', 'stickers');
    mkdirSync(stickersDir, { recursive: true });
    const img = await makeNoisyPng(160, 160, 88);
    writeFileSync(join(stickersDir, 'happy.png'), img);
    const lib = openLib(ctx.botDir);
    const scanned = lib.scan();
    lib.save(scanned.revision, 'happy.png', { tags: ['开心'], desc: '开心比心', tone: 'cute' });

    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true,
      wsUrl: bot.url,
      groupIds: '1001',
      wakeWords: '小尘',
      backfill: false,
      limits: { ...ctx.cfg.limits, maxGlobalPer5Sec: 10, maxGroupPer10Minutes: 20 },
      stickers: {
        enabled: true,
        minTextGap: 0,
        deliveryMode: 'separate',
        maxPerGroupPerDay: 1,
        autoTag: { provider: 'auto', apiBaseUrl: '', model: '', batchSize: 5 },
        steal: { enabled: false, maxCandidates: 300, autoPromoteMinSeen: 0 },
      },
    });

    const receipts: string[] = [];
    let world!: QQMoteWorld;
    const events: EventEnvelope[] = [];
    let cursor = 0;

    const host: WorldHost = {
      store: {
        latestCursor: () => cursor,
        get: (c: number) => events.find(e => e.cursor === c),
        range: () => events,
      } as unknown as WorldHost['store'],
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const ev: EventEnvelope = {
          ...input,
          blobs: input.blobs?.map((b, i) => ({
            handle: `blob_${cursor + 1}_${i}`,
            mime: 'mime' in b ? b.mime : 'image/png',
            fallbackText: b.fallbackText,
          })),
          origin: input.origin ?? 'external',
          run: 'run-sticker-1',
          cursor: ++cursor,
          contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
        };
        events.push(ev);
        return ev;
      },
      pushDeferred: async () => ({}),
      blob: { put: async () => ({ handle: 'b1', mime: 'image/png', bytes: 0, fallbackText: '' }), get: async () => null },
      reportUsage: () => {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true } as unknown as WorldHost['modelFacts'],
      log: nullLogger(),
      cognition: {
        async request(req: { brief: string }) {
          const parsed = JSON.parse(req.brief) as { op: string; turn?: string };
          if (parsed.op === 'probe') {
            return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 3, digest: true }) };
          }
          if (parsed.op === 'turn' && parsed.turn) {
            const replyTool = world.tools().find(t => t.name === 'qqmote_reply')!;
            const out = await replyTool.handler(
              { turn: parsed.turn, text: '哈哈好耶', sticker: '开心' },
              { role: 'fork', log: nullLogger() },
            );
            receipts.push(typeof out === 'string' ? out : out.text);
            return { text: JSON.stringify({ v: 2, ok: true, calls: 1, input: 10, output: 10, providerMs: 5, receipts: [] }) };
          }
          return { error: 'unsupported' };
        },
      },
    } as unknown as WorldHost;

    world = new QQMoteWorld(ctx, undefined, {
      burst: { normalMs: 5, bareMs: 5, maxMs: 10 },
      stickerSeparatePauseMs: 5,
    });

    const waitFor = async (fn: () => boolean) => {
      const end = Date.now() + 4000;
      while (Date.now() < end) {
        if (fn()) return;
        await new Promise(r => setTimeout(r, 20));
      }
    };

    try {
      await world.start(host);

      // 轮次 1：deliveryMode='separate' -> 先纯文字，再独立动画表情气泡 (sub_type:1, summary:'[动画表情]')
      bot.push({
        post_type: 'message', message_type: 'group', group_id: 1001, user_id: 2001, message_id: 5001,
        time: Math.floor(Date.now() / 1000), sender: { card: '小明' },
        message: [{ type: 'text', data: { text: '小尘 你好呀' } }],
      });
      await waitFor(() => receipts.length === 1);

      expect(receipts[0]).toContain('独立表情气泡');
      expect(bot.sent).toHaveLength(2);
      const firstSegs = bot.sent[0].params.message as Array<{ type: string; data: Record<string, unknown> }>;
      const secondSegs = bot.sent[1].params.message as Array<{ type: string; data: Record<string, unknown> }>;
      expect(firstSegs.some(s => s.type === 'text')).toBe(true);
      expect(firstSegs.some(s => s.type === 'image')).toBe(false);
      expect(secondSegs).toHaveLength(1);
      expect(secondSegs[0]).toMatchObject({
        type: 'image',
        data: { sub_type: 1, summary: '[动画表情]' },
      });
      expect(String(secondSegs[0].data.file)).toMatch(/^base64:\/\//);
      expect(lib.list({}, {}).items[0].useCount).toBe(1);

      // 轮次 2：已达当日上限 maxPerGroupPerDay=1 -> 仅发文字，不发第二个气泡
      bot.push({
        post_type: 'message', message_type: 'group', group_id: 1001, user_id: 2002, message_id: 5002,
        time: Math.floor(Date.now() / 1000), sender: { card: '小红' },
        message: [{ type: 'text', data: { text: '小尘 再来一张' } }],
      });
      await waitFor(() => receipts.length === 2);
      expect(receipts[1]).toContain('今日表情已达上限');
      expect(bot.sent).toHaveLength(3);

      // 轮次 3：热切回默认 inline 并放宽上限 -> 单条图文混排气泡
      ctx.cfg.stickers.deliveryMode = 'inline';
      ctx.cfg.stickers.maxPerGroupPerDay = 24;
      bot.push({
        post_type: 'message', message_type: 'group', group_id: 1001, user_id: 2003, message_id: 5003,
        time: Math.floor(Date.now() / 1000), sender: { card: '小蓝' },
        message: [{ type: 'text', data: { text: '小尘 切换混排试试' } }],
      });
      await waitFor(() => receipts.length === 3);
      expect(receipts[2]).toContain('图文消息');
      expect(bot.sent).toHaveLength(4);
      const inlineSegs = bot.sent[3].params.message as Array<{ type: string }>;
      expect(inlineSegs.some(s => s.type === 'text')).toBe(true);
      expect(inlineSegs.some(s => s.type === 'image')).toBe(true);
      expect(lib.list({}, {}).items[0].useCount).toBe(2);
    } finally {
      await world.stop();
      await bot.close();
    }
  });
});

/** 构造与 QQ NT 线上同构的 base64url Protobuf fileid（field 2 = 20字节 SHA-1，field 5 = 每次发送变化的上传时间戳）。 */
function encodeFakeQqNtFileId(sha1Hex: string, uploadNonce: number, region = 'gz'): string {
  const sha1 = Buffer.from(sha1Hex, 'hex');
  const regionBuf = Buffer.from(region, 'ascii');
  const varint = (n: number) => {
    const out: number[] = [];
    let v = BigInt(n);
    while (v >= 0x80n) {
      out.push(Number((v & 0x7fn) | 0x80n));
      v >>= 7n;
    }
    out.push(Number(v));
    return Buffer.from(out);
  };
  const payload = Buffer.concat([
    Buffer.from([0x08, 0x01]),                                     // field 1: varint
    Buffer.from([0x12, sha1.length]), sha1,                        // field 2: 20-byte content SHA-1
    Buffer.from([0x28]), varint(uploadNonce),                      // field 5: volatile upload nonce
    Buffer.from([0x82, 0x01, regionBuf.length]), regionBuf,        // field 16: CDN region
  ]);
  return payload.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('Batch resilience, sticker folders, dynamic stickerFolder, and QQ NT protobuf stealer', () => {
  it('queues selected pages beyond fifty, reports per-file failures and never touches unselected images', async () => {
    const { botDir, stickersDir } = makeBotDir();
    const png = await makeNoisyPng(96, 96, 808);
    for (let i = 0; i < 54; i++) writeFileSync(join(stickersDir, `pick-${i}.png`), Buffer.concat([png, Buffer.from([i])]));
    const lib = openLib(botDir);
    lib.scan();
    const page = lib.list({ search: 'pick-' }, {});
    expect(page.items).toHaveLength(36);
    expect(page.matches).toHaveLength(54);
    const files = page.matches.slice(0, 53);
    expect(lib.targetsForAutoTag('untagged')).toHaveLength(50);
    writeFileSync(join(stickersDir, files[51]), 'broken');
    const sizes: number[] = [];
    const tagger = new StickerAutoTagger({
      botDir, stickers: lib, getVisionKey: () => undefined, hasForkCognition: () => true,
      getAutoTagConfig: () => ({ ...STICKERS_AUTO_TAG_DEFAULTS, batchSize: 10 }),
      getHost: () => ({
        modelFacts: { accepts: () => true },
        cognition: { async request(req: { brief: string }) {
          const items = JSON.parse(req.brief).items as { n: number }[];
          sizes.push(items.length);
          return { text: JSON.stringify({ ok: true, items: items.map(({ n }) => ({ n, moods: ['开心'], desc: `图 ${n}` })) }) };
        } },
      } as unknown as WorldHost),
    });
    const result = await tagger.runBlocking({ mode: 'files', files });
    expect(sizes).toEqual([10, 10, 10, 10, 10, 2]);
    expect(result).toMatchObject({ total: 53, processed: 53, succeeded: 52, failed: 1 });
    expect(result.results?.filter(r => r.state !== 'success')).toEqual([{ file: files[51], state: 'failed' }]);
    expect(lib.list({ status: 'untagged' }, {}).matches.sort()).toEqual([files[51], page.matches[53]].sort());
    const initial = tagger.start({ mode: 'files', files });
    expect(initial.results?.filter(r => r.state === 'active')).toHaveLength(10);
    tagger.stop();
    await vi.waitFor(() => expect(tagger.status().running).toBe(false));
    expect(tagger.status().results?.every(r => r.state === 'skipped')).toBe(true);
    expect(sizes).toHaveLength(6);
  });

  it('sends ten images and a remainder on both vision paths, matching out-of-order tags to the right files', async () => {
    const { botDir, stickersDir } = makeBotDir();
    for (let i = 0; i < 11; i++) {
      writeFileSync(join(stickersDir, `img-${i}.png`), await makeNoisyPng(96, 96, 600 + i));
    }
    const lib = openLib(botDir);
    lib.scan();
    const files = lib.targetsForAutoTag('untagged').map(rec => rec.file);
    const batches: number[][] = [];
    const reply = (numbers: number[]) => {
      batches.push(numbers);
      return numbers.map(n => ({ n, moods: ['开心'], tags: ['猫猫'], desc: `批次 ${batches.length} 图 ${n}` })).reverse();
    };
    const host = {
      modelFacts: { accepts: () => true },
      cognition: {
        async request(req: { brief: string }) {
          const { items } = JSON.parse(req.brief) as { items: Array<{ n: number }> };
          return { text: JSON.stringify({ ok: true, items: reply(items.map(it => it.n)) }) };
        },
      },
    } as unknown as WorldHost;
    const config = { ...STICKERS_AUTO_TAG_DEFAULTS, batchSize: 10 };
    const budgets: number[] = [];
    const tagger = new StickerAutoTagger({
      botDir, stickers: lib,
      getAutoTagConfig: () => config,
      getVisionKey: () => undefined,
      getHost: () => host,
      hasForkCognition: () => true,
      fetcher: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          max_tokens: number; messages: Array<{ content: Array<{ type: string }> }>;
        };
        budgets.push(body.max_tokens);
        const images = body.messages[1].content.filter(part => part.type === 'image_url');
        const items = reply(images.map((_, idx) => idx + 1));
        return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) } }] });
      },
    });
    const expected = [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1]];
    expect(tagger.start({ mode: 'untagged' })).toMatchObject({ running: true, source: 'active' });
    await vi.waitFor(() => expect(tagger.status().running).toBe(false), { timeout: 5_000 });
    expect(tagger.status()).toMatchObject({ processed: 11, succeeded: 11, failed: 0 });
    expect(batches).toEqual(expected);
    const descriptions = new Map(lib.list({}, {}).items.map(it => [it.file, it.desc]));
    expect(descriptions.get(files[0])).toBe('批次 1 图 1');
    expect(descriptions.get(files[9])).toBe('批次 1 图 10');
    expect(descriptions.get(files[10])).toBe('批次 2 图 1');

    batches.length = 0;
    config.apiBaseUrl = 'http://127.0.0.1:11434/v1';
    config.model = 'vision';
    const status = await tagger.runBlocking({ mode: 'files', files, overwrite: true });
    expect(status).toMatchObject({ source: 'custom', processed: 11, succeeded: 11, failed: 0 });
    expect(batches).toEqual(expected);
    expect(budgets[0]).toBeGreaterThan(budgets[1]);
  });

  it('honors a saved batch of five, injects folder context, retries transient errors, splits failing batches, and filters omitted descriptions', async () => {
    const { botDir, stickersDir } = makeBotDir();
    const catDir = join(stickersDir, '星芒猫');
    mkdirSync(catDir, { recursive: true });
    for (let i = 1; i <= 6; i++) {
      writeFileSync(join(catDir, `c${i}.png`), await makeNoisyPng(120, 120, 700 + i));
    }
    const lib = openLib(botDir);
    lib.scan();
    lib.saveFolderMeta('星芒猫', '蓝紫粉猫耳少女，极其猫本人形象');

    const batchSizes: number[] = [];
    const seenFolders: Array<{ folder?: string; folderDesc?: string }> = [];
    let callIdx = 0;
    const mockHost = {
      modelFacts: { accepts: () => true },
      cognition: {
        async request(req: { brief: string }) {
          callIdx++;
          const parsed = JSON.parse(req.brief) as {
            items: Array<{ n: number; folder?: string; folderDesc?: string }>;
          };
          batchSizes.push(parsed.items.length);
          for (const it of parsed.items) seenFolders.push({ folder: it.folder, folderDesc: it.folderDesc });

          // 第 1 次请求模拟偶发网络超时 -> 自动重试后恢复
          if (callIdx === 1) return { error: 'transient timeout' };
          // 第 2 次（重试成功）故意把第 1 项标成“已省略”，验证被拦截并由单批漏项补跑自动救回
          if (callIdx === 2) {
            return {
              text: JSON.stringify({
                v: 2,
                ok: true,
                model: 'active-v4',
                items: parsed.items.map(it => it.n === 1
                  ? { n: 1, moods: ['开心'], tags: ['未知'], cues: [], desc: '第1项附件已省略，无法读取画面与配字', avoid: '', tone: 'neutral' }
                  : { n: it.n, moods: ['开心'], tags: ['星芒猫', '微笑'], cues: [], desc: `猫猫表情 #${it.n}`, avoid: '', tone: 'cute' }),
              }),
            };
          }
          return {
            text: JSON.stringify({
              v: 2,
              ok: true,
              model: 'active-v4',
              items: parsed.items.map(it => ({
                n: it.n, moods: ['开心'], tags: ['星芒猫', '卖萌'], cues: [], desc: `成功识别 #${it.n}`, avoid: '', tone: 'cute',
              })),
            }),
          };
        },
      },
    } as unknown as WorldHost;

    const activeTagger = new StickerAutoTagger({
      botDir,
      stickers: lib,
      getAutoTagConfig: () => ({ provider: 'active', apiBaseUrl: '', model: '', batchSize: 5 }),
      getVisionKey: () => undefined,
      getHost: () => mockHost,
      hasForkCognition: () => true,
      retryDelaysMs: [0, 0],
    });

    const st = await activeTagger.runBlocking({ mode: 'untagged' });
    expect(st).toMatchObject({ running: false, total: 6, processed: 6, succeeded: 6, failed: 0, lastError: '' });
    // 首批 5 张、整批重试、补回漏项、最后 1 张。
    expect(batchSizes).toEqual([5, 5, 1, 1]);
    expect(seenFolders.every(f => f.folder === '星芒猫' && f.folderDesc === '蓝紫粉猫耳少女，极其猫本人形象')).toBe(true);
    const itemsAfter = lib.list({}, {}).items;
    expect(itemsAfter.every(i => i.desc && !i.desc.includes('已省略'))).toBe(true);

    // 验证 fill-missing 也能自动捞出历史已被污染成“已省略”的旧行并替换
    const rev1 = lib.list({}, {}).revision;
    lib.save(rev1, '星芒猫/c1.png', { tags: ['开心'], desc: '第1项附件已省略，无法读取画面与配字' });
    expect(activeTagger.start({ mode: 'untagged' })).toMatchObject({ running: false, total: 0, lastError: '' });
    expect(batchSizes).toEqual([5, 5, 1, 1]);
    expect(lib.targetsForAutoTag('fill-missing').map(r => r.file)).toEqual(['星芒猫/c1.png']);
    const refillSt = await activeTagger.runBlocking({ mode: 'fill-missing' });
    expect(refillSt).toMatchObject({ total: 1, succeeded: 1, failed: 0 });
    expect(lib.list({}, {}).items.find(i => i.file === '星芒猫/c1.png')?.desc).not.toContain('已省略');

    // 验证多图批遇持续失败时折半拆批自愈，且部分成功不以红字错误遮盖成果
    const splitDir = makeBotDir();
    for (let i = 1; i <= 4; i++) {
      writeFileSync(join(splitDir.stickersDir, `p${i}.png`), await makeNoisyPng(110, 110, 800 + i));
    }
    const splitLib = openLib(splitDir.botDir);
    splitLib.scan();
    // 预设第 3 张永远报错，其他 3 张拆开后各自成功
    const badBuf = await prepareStickerForVision(
      await makeNoisyPng(110, 110, 803),
      'image/png',
    );
    const splitTagger = new StickerAutoTagger({
      botDir: splitDir.botDir,
      stickers: splitLib,
      getAutoTagConfig: () => ({ provider: 'custom', apiBaseUrl: 'http://127.0.0.1:11434/v1', model: 'vlm', batchSize: 4 }),
      getVisionKey: () => 'k',
      getHost: () => undefined,
      hasForkCognition: () => false,
      retryDelaysMs: [0],
      fetcher: (async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages: Array<{ content: unknown }> };
        const userParts = body.messages[1].content as Array<{ type: string; image_url?: { url: string } }>;
        const imgs = userParts.filter(p => p.type === 'image_url').map(p => p.image_url?.url ?? '');
        if (imgs.some(u => u.includes(badBuf.base64))) {
          return new Response('bad image', { status: 500 });
        }
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                items: imgs.map((_, idx) => ({
                  n: idx + 1, moods: ['开心'], tags: ['自愈'], cues: [], desc: `拆批成功 #${idx + 1}`, avoid: '', tone: 'cute',
                })),
              }),
            },
          }],
        }), { status: 200 });
      }) as typeof fetch,
    });
    const splitSt = await splitTagger.runBlocking({ mode: 'untagged' });
    expect(splitSt).toMatchObject({ total: 4, processed: 4, succeeded: 3, failed: 1, lastError: '' });
  });

  it('supports folder create/describe/move/promote, folder-aware pickSticker, and dynamic replyTool stickerFolder enum', async () => {
    const { botDir, stickersDir } = makeBotDir();
    const catPng = await makeNoisyPng(140, 140, 901);
    const fishPng = await makeNoisyPng(140, 140, 902);
    const candPng = await makeNoisyPng(140, 140, 903);
    writeFileSync(join(stickersDir, 'cat.png'), catPng);
    mkdirSync(join(stickersDir, '大肥鱼'), { recursive: true });
    writeFileSync(join(stickersDir, '大肥鱼', 'fish.png'), fishPng);
    mkdirSync(join(stickersDir, '_stolen'), { recursive: true });
    writeFileSync(join(stickersDir, '_stolen', 'cand.png'), candPng);

    const lib = openLib(botDir);
    lib.scan();
    const created = lib.createFolder('星芒猫', '蓝紫粉猫耳少女，极其猫本人');
    expect(created.folder).toMatchObject({ name: '星芒猫', count: 0, description: '蓝紫粉猫耳少女，极其猫本人' });
    lib.saveFolderMeta('大肥鱼', '日常吐槽咸鱼表情');

    let list = lib.list({}, {});
    expect(list.folders.map(f => ({ name: f.name, desc: f.description }))).toEqual([
      { name: '大肥鱼', desc: '日常吐槽咸鱼表情' },
      { name: '星芒猫', desc: '蓝紫粉猫耳少女，极其猫本人' },
    ]);

    // 先打标再移动文件，验证磁盘物理移动且保留全部元数据
    let rev = lib.save(list.revision, 'cat.png', { tags: ['开心', '猫耳'], desc: '猫猫开心比心', tone: 'cute' }).revision;
    rev = lib.save(rev, '大肥鱼/fish.png', { tags: ['开心', '咸鱼'], desc: '肥鱼翻身', tone: 'neutral' }).revision;
    const moved = lib.moveSticker(rev, 'cat.png', '星芒猫');
    expect(moved.file).toBe('星芒猫/cat.png');
    expect(existsSync(join(stickersDir, 'cat.png'))).toBe(false);
    expect(existsSync(join(stickersDir, '星芒猫', 'cat.png'))).toBe(true);
    expect(moved.item).toMatchObject({ file: '星芒猫/cat.png', tags: ['开心', '猫耳'], desc: '猫猫开心比心' });

    // 候选池收编时可直接指定目标目录，一步移出 _stolen/
    const candRev = lib.list({ status: 'candidate' }, {}).revision;
    const promoted = lib.promote(candRev, ['_stolen/cand.png'], '大肥鱼');
    expect(promoted.promoted).toBe(1);
    expect(existsSync(join(stickersDir, '_stolen', 'cand.png'))).toBe(false);
    expect(existsSync(join(stickersDir, '大肥鱼', 'cand.png'))).toBe(true);

    // 选图按 folder 优先：指定「星芒猫」时即使同情绪有「大肥鱼」也优先选「星芒猫」
    expect(pickSticker(botDir, '开心', '你好', [], { folder: '星芒猫' })?.file).toBe('星芒猫/cat.png');
    expect(pickSticker(botDir, '开心', '你好', [], { folder: '大肥鱼' })?.file).toBe('大肥鱼/fish.png');
    // 若指定目录下暂无精确匹配该情绪的图，优先在该目录下挑通用图；空/不存在目录才回落全库
    expect(pickSticker(botDir, '委屈', '你好', [], { folder: '星芒猫' })?.file).toBe('星芒猫/cat.png');
    expect(pickSticker(botDir, '开心', '你好', [], { folder: '不存在目录' })).toBeDefined();

    // 动态工具定义：自动把非空目录与说明注入 qqmote_reply.parameters.properties.stickerFolder
    const hints = lib.listActiveFolderHints();
    expect(hints.map(h => h.name)).toEqual(['大肥鱼', '星芒猫']);
    let forwarded: { sticker?: string; folder?: string } = {};
    const tool = replyTool(async (_turn, _text, _sig, sticker, stickerFolder) => {
      forwarded = { sticker, folder: stickerFolder };
      return { text: 'ok' };
    }, hints);
    const folderProp = (tool.parameters as { properties: Record<string, Record<string, unknown>> }).properties.stickerFolder;
    expect(folderProp.enum).toEqual(['大肥鱼', '星芒猫']);
    expect(String(folderProp.description)).toContain('星芒猫(蓝紫粉猫耳少女');

    const res = await tool.handler(
      { turn: 't1', text: '来一张猫猫', sticker: '开心', stickerFolder: '星芒猫' },
      { role: 'fork', log: nullLogger() },
    );
    expect(res).toEqual({ text: 'ok' });
    expect(forwarded).toEqual({ sticker: '开心', folder: '星芒猫' });
  });

  it('decodes QQ NT protobuf field-2 SHA-1 across changing upload nonces, persists pre_seen across restarts, and defaults to 2-sighting + 2048KB GIF', async () => {
    expect(STICKERS_AUTO_TAG_DEFAULTS.batchSize).toBe(4);
    expect(STICKERS_STEAL_DEFAULTS.minSeenToDownload).toBe(2);
    expect(STICKERS_STEAL_DEFAULTS.maxGifKb).toBe(2048);
    expect(STEAL_MAX_GIF_BYTES).toBe(2048 * 1024);

    const sha1Hex = 'e62bccd46b2d3fae2c55c296a41bcd737cd99ba0';
    const fidA = encodeFakeQqNtFileId(sha1Hex, 1797400001, 'gz');
    const fidB = encodeFakeQqNtFileId(sha1Hex, 1797500999, 'nj');
    expect(fidA).not.toBe(fidB);
    expect(decodeQqNtFileIdSha1(fidA)).toBe(`sha1:${sha1Hex}`);
    expect(decodeQqNtFileIdSha1(fidB)).toBe(`sha1:${sha1Hex}`);

    const urlA = `https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=${fidA}&rkey=AAA`;
    const urlB = `https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=${fidB}&rkey=BBB`;
    expect(extractQqFileId(urlA)).toBe(`sha1:${sha1Hex}`);
    expect(extractQqFileId(urlB)).toBe(`sha1:${sha1Hex}`);

    const { botDir } = makeBotDir();
    const img = await makeNoisyPng(160, 160, 955);
    let fetches = 0;
    const mockFetcher = (async () => {
      fetches++;
      return new Response(new Uint8Array(img), { status: 200, headers: { 'content-length': String(img.length) } });
    }) as typeof fetch;

    const makeStealLine = (id: string, url: string) => {
      const normalized = normalize({
        post_type: 'message', message_type: 'group', group_id: 1001, user_id: 2001,
        message_id: Number(id), time: Math.floor(Date.now() / 1000),
        sender: { card: '群友' },
        message: [{ type: 'image', data: { url, sub_type: 1 } }],
      }, '1001', '90001', '');
      return normalized!;
    };

    const stealCfg = { enabled: true, maxCandidates: 50, minSeenToDownload: 2, maxGifKb: 2048, autoPromoteMinSeen: 0 };

    // 第 1 次运行：见到 urlA（第 1 次出现），未达 2 次不下载，关闭落盘 pre_seen
    const lib1 = openLib(botDir);
    const tagger1 = new StickerAutoTagger({
      botDir, stickers: lib1,
      getAutoTagConfig: () => ({ provider: 'active', apiBaseUrl: '', model: '', batchSize: 4 }),
      getVisionKey: () => undefined, getHost: () => undefined, hasForkCognition: () => false,
    });
    const stealer1 = new StickerStealer(lib1, tagger1, () => stealCfg, mockFetcher);
    stealer1.observe('scope_g1', makeStealLine('8001', urlA), '1001');
    expect(fetches).toBe(0);
    expect(stealer1.stats()).toMatchObject({ observed: 1, waiting: 1, downloaded: 0 });
    stealer1.stop();
    lib1.close();

    // 模拟进程重启：新建 StickerLibrary 与 StickerStealer，在另一个群见到不同 fileid 的 urlB（同 SHA-1）-> 直接满 2 次并下载入池
    const lib2 = openLib(botDir);
    const tagger2 = new StickerAutoTagger({
      botDir, stickers: lib2,
      getAutoTagConfig: () => ({ provider: 'active', apiBaseUrl: '', model: '', batchSize: 4 }),
      getVisionKey: () => undefined, getHost: () => undefined, hasForkCognition: () => false,
    });
    const stealer2 = new StickerStealer(lib2, tagger2, () => stealCfg, mockFetcher);
    expect(stealer2.stats().waiting).toBe(1);
    stealer2.observe('scope_g2', makeStealLine('8002', urlB), '1002');
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && lib2.list({ status: 'candidate' }, {}).candidateCount < 1) {
      await new Promise(r => setTimeout(r, 20));
    }
    expect(fetches).toBe(1);
    expect(lib2.list({ status: 'candidate' }, {}).candidateCount).toBe(1);
    expect(lib2.list({ status: 'candidate' }, {}).items[0].seenCount).toBe(2);
    expect(stealer2.stats()).toMatchObject({ observed: 1, waiting: 0, downloaded: 1 });
    stealer2.stop();
  });
});
