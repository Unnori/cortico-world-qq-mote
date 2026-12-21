import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import definition from '../src/index.ts';
import { normalize } from '../src/normalize.ts';
import { SceneBuffer } from '../src/scene.ts';
import { QQMoteWorld } from '../src/world.ts';

interface MockOneBot {
  url: string;
  sent: Array<{ action: string; params: Record<string, unknown> }>;
  sockets: Set<WebSocket>;
  push(frame: Record<string, unknown>): void;
  dropAll(): void;
  close(): Promise<void>;
}

async function startMockOneBot(selfId = 90001): Promise<MockOneBot> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => wss.once('listening', resolve));
  const address = wss.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  let seq = 8000;
  const bot: MockOneBot = {
    url: `ws://127.0.0.1:${port}`,
    sent: [],
    sockets: new Set(),
    push(frame) {
      const payload = JSON.stringify(frame);
      for (const ws of bot.sockets) if (ws.readyState === ws.OPEN) ws.send(payload);
    },
    dropAll() {
      for (const ws of bot.sockets) ws.terminate();
    },
    close: () => new Promise(resolve => {
      bot.dropAll();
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
        return;
      }
      if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ group_id: 1001, group_name: '测试群A' }], echo: frame.echo }));
        return;
      }
      if (frame.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'send_group_msg' || frame.action === 'send_private_msg') {
        bot.sent.push({ action: frame.action, params: frame.params });
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
      }
    });
  });
  return bot;
}

function fakeHost(cognition: WorldHost['cognition']) {
  const events: EventEnvelope[] = [];
  let cursor = 0;
  const host: WorldHost = {
    store: {
      latestCursor: () => cursor,
      get: (c: number) => events.find(e => e.cursor === c),
      range: (q?: { source?: string; senderKey?: string; fromCursor?: number; toCursor?: number; limit?: number }) => {
        let out = events.filter(e =>
          (!q?.source || e.source === q.source)
          && (!q?.senderKey || e.senderKey === q.senderKey)
          && (q?.fromCursor === undefined || e.cursor >= q.fromCursor)
          && (q?.toCursor === undefined || e.cursor <= q.toCursor));
        if (q?.limit !== undefined) out = out.slice(-q.limit);
        return out;
      },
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
        run: 'run-warm-1',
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
    modelFacts: { accepts: (mime: string) => mime.startsWith('image/') } as unknown as WorldHost['modelFacts'],
    log: nullLogger(),
    cognition,
  } as unknown as WorldHost;
  return { host, events };
}

async function waitFor(fn: () => boolean, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  throw new Error('waitFor timed out');
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

describe('SceneBuffer incremental warm framing & monotonic person refs', () => {
  it('preserves monotonic p1..pN refs, keeps 本号 label via botSenderId, skips own reply unless quoted, and retains mid-turn messages', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    const sec = Math.floor(now / 1000);
    const buf = new SceneBuffer('Asia/Shanghai');

    const msg = (id: number, uid: number, card: string, text: string, dt = 0, extra: unknown[] = []) =>
      normalize({
        post_type: 'message', message_type: 'group', group_id: 1001, self_id: 90001,
        user_id: uid, message_id: id, time: sec + dt, sender: { card },
        message: [...extra, { type: 'text', data: { text } }],
      }, '1001', '90001')!;

    const m1 = msg(1, 5001, '甲', '早上好', 0);
    const m2 = msg(2, 5002, '乙', '早呀', 1);
    const t1 = msg(3, 5001, '甲', '帮我看看', 2, [{ type: 'at', data: { qq: '90001' } }]);
    buf.accept(m1, now + 2_000);
    buf.accept(m2, now + 2_000);
    buf.accept(t1, now + 2_000);

    const view1 = buf.snapshot(t1, 'mention', 'turn-1', 'scope-1', now + 2_000, buf.before(t1), {
      kind: 'group', botSenderId: '90001',
    })!;
    expect(view1.incrementalUsed).toBe(false);
    // p1 = actor (5001 甲), p2 = 5002 乙
    expect(view1.orderedPeople).toEqual(['5001', '5002']);

    // While Turn 1 is in flight, user 5003 sends m4 BEFORE Bot's reply echo arrives!
    const m4 = msg(4, 5003, '丙', '顺便问下中午吃啥', 3);
    buf.accept(m4, now + 3_000);
    buf.acceptBotEcho({
      id: '8001', sender: '90001', label: '你', atMs: (sec + 4) * 1000,
      parts: ['我看完了'], called: false, bot: true, mention: false, intact: true,
    }, now + 4_000);

    // Turn 2 triggered by 5002 (not quoting 8001)
    const t2 = msg(5, 5002, '乙', '顺便也看看我这个', 5, [{ type: 'at', data: { qq: '90001' } }]);
    buf.accept(t2, now + 5_000);

    const view2 = buf.snapshot(t2, 'mention', 'turn-2', 'scope-1', now + 5_000, buf.before(t2), {
      kind: 'group',
      sinceId: t1.id,
      skipIds: new Set(['8001']),
      seedPeople: [...view1.orderedPeople, '90001'],
      seedLabels: view1.peopleLabels,
      botSenderId: '90001',
    })!;
    expect(view2.incrementalUsed).toBe(true);
    // Monotonic numbering preserved: 5001=p1, 5002=p2, 90001=p3 本号, newcomer 5003=p4
    expect(view2.orderedPeople).toEqual(['5001', '5002', '90001', '5003']);
    expect(view2.text).toContain('p1 "甲"，p2 "乙"，p3 本号，p4 "丙"');
    // Old Turn 1 lines & Turn 1's own bot reply are omitted, while mid-turn m4 IS preserved!
    expect(view2.text).not.toContain('早上好');
    expect(view2.text).not.toContain('我看完了');
    expect(view2.text).toContain('顺便问下中午吃啥');
    expect(view2.text).toContain('顺便也看看我这个');

    // If Turn 2 explicitly QUOTES 8001, 8001 MUST be retained so [引用m2] resolves cleanly
    const t2Quote = msg(6, 5002, '乙', '刚才那句展开说说', 6, [
      { type: 'reply', data: { id: '8001' } },
      { type: 'at', data: { qq: '90001' } },
    ]);
    buf.accept(t2Quote, now + 6_000);
    const viewQuote = buf.snapshot(t2Quote, 'reply', 'turn-2q', 'scope-1', now + 6_000, buf.before(t2Quote), {
      kind: 'group',
      sinceId: t1.id,
      skipIds: new Set(['8001']),
      seedPeople: view1.orderedPeople,
      seedLabels: view1.peopleLabels,
      botSenderId: '90001',
    })!;
    expect(viewQuote.text).toContain('我看完了');
    expect(viewQuote.text).toContain('[引用m2]');
  });
});

describe('QQMoteWorld end-to-end warm slot lifecycle', () => {
  it('reuses warm incremental turns, retries cold transparently on warmReset, seals after media, and supports DM warm slots', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-warm-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const tinyPng = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 80, g: 140, b: 220 } },
    }).png().toBuffer();
    const realFetch = globalThis.fetch;
    const downloads: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://multimedia.nt.qq.com.cn/')) {
        downloads.push(url);
        if (url.endsWith('/missing.png')) return new Response(null, { status: 404 });
        return new Response(new Uint8Array(tinyPng), { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return realFetch(input, init);
    });

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001'],
      wakeWords: '猫猫',
      backfill: false,
      media: { enabled: true },
      limits: {
        ...ctx.cfg.limits,
        maxGlobalPer5Sec: 20,
        maxGlobalPerMinute: 60,
        maxGroupPer10Minutes: 50,
        maxSendsPer5Minutes: 50,
        minIntervalSec: 0,
        maxQuickFollows: 10,
        maxPer180Sec: 20,
        maxPer40Minutes: 50,
        maxDaily: 100,
      },
      dm: { enabled: true, allowUsers: '7001', maxPer10Minutes: 30, backfill: false },
    });

    interface ObservedTurn {
      senderKey: string;
      text: string;
      blobs: number;
      warm?: { id: string; seq: number; sealAfter?: boolean };
    }
    const observed: ObservedTurn[] = [];
    let simulateResetOnce = true;
    let world!: QQMoteWorld;

    const { host, events } = fakeHost({
      request: async req => {
        const cmd = JSON.parse(req.brief) as {
          op: string; turn?: string; cursor?: number;
          warm?: { id: string; seq: number; sealAfter?: boolean };
        };
        if (cmd.op === 'probe') {
          return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 3, digest: true, warmSlot: true, followup: true }) };
        }
        if (cmd.op === 'turn' && cmd.turn && cmd.cursor) {
          const ev = events.find(e => e.cursor === cmd.cursor)!;
          observed.push({ senderKey: ev.senderKey ?? '', text: ev.text, blobs: ev.blobs?.length ?? 0, warm: cmd.warm });

          // Simulate warmReset on group seq=3 once -> World must transparently retry cold with seq=1
          if (ev.senderKey === 'qqmote.group' && cmd.warm?.seq === 3 && simulateResetOnce) {
            simulateResetOnce = false;
            return {
              text: JSON.stringify({
                v: 2, ok: false, warmReset: true, calls: 0, input: 0, output: 0, providerMs: 0, receipts: [],
              }),
            };
          }

          await world.tools()[0].handler(
            { turn: cmd.turn, text: `回复#${observed.length}` },
            { role: 'group', log: nullLogger() },
          );
          const kept = !!cmd.warm && !cmd.warm.sealAfter && (ev.blobs?.length ?? 0) === 0;
          return {
            text: JSON.stringify({
              v: 2, ok: true, session: `s-${observed.length}`,
              calls: 1, input: 100, output: 15, providerMs: 20, receipts: ['qqmote_reply: ok'],
              ...(cmd.warm ? { warm: { id: cmd.warm.id, seq: cmd.warm.seq, kept } } : {}),
            }),
          };
        }
        return { error: 'unknown' };
      },
    });

    world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120, burst: { normalMs: 10, bareMs: 20, maxMs: 60 } });
    cleanups.push(() => world.stop());
    await world.start(host);

    const ts = Math.floor(Date.now() / 1000) - 20;
    // Background + Turn 1
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5002, message_id: 10, time: ts,
      sender: { card: '乙' }, message: [{ type: 'text', data: { text: '初始背景句' } }],
    });
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 11, time: ts + 1,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '第一轮问题' } }],
    });
    await waitFor(() => onebot.sent.length === 1);

    expect(observed[0].warm).toMatchObject({ seq: 1 });
    expect(observed[0].text).toContain('初始背景句');
    expect(observed[0].text).toContain('p1 "甲"，p2 "乙"');
    const warmId1 = observed[0].warm!.id;

    // Turn 2: bystander speaks + user wakes -> incremental seq=2, same warmId, monotonic p1/p2, NO repeated 初始背景句 or 回复#1
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5003, message_id: 12, time: ts + 2,
      sender: { card: '丙' }, message: [{ type: 'text', data: { text: '中间路人插句' } }],
    });
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5002, message_id: 13, time: ts + 3,
      sender: { card: '乙' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '第二轮追问' } }],
    });
    await waitFor(() => onebot.sent.length === 2);

    expect(observed[1].warm).toEqual({ id: warmId1, seq: 2 });
    expect(observed[1].text).not.toContain('初始背景句');
    expect(observed[1].text).not.toContain('回复#1');
    expect(observed[1].text).toContain('中间路人插句');
    expect(observed[1].text).toContain('p1 "甲"，p2 "乙"，p3 "丙"');

    // Turn 3: hits mock warmReset on seq=3 -> transparently retries cold with seq=1 and full context!
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 14, time: ts + 4,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '第三轮触发重置' } }],
    });
    await waitFor(() => onebot.sent.length === 3);

    expect(observed[2].warm).toEqual({ id: warmId1, seq: 3 });
    expect(observed[3].warm?.seq).toBe(1);
    expect(observed[3].warm?.id).not.toBe(warmId1);
    expect(observed[3].text).toContain('初始背景句');
    const warmId2 = observed[3].warm!.id;

    // Turn 4 (media): reuses warmId2 with seq=2 AND sealAfter=true -> clears warm slot afterward!
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 15, time: ts + 5,
      sender: { card: '甲' },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: '帮我看下这张图' } },
        { type: 'image', data: { url: 'https://multimedia.nt.qq.com.cn/warm-seal-test.png' } },
      ],
    });
    await waitFor(() => onebot.sent.length === 4);

    expect(observed[4].blobs).toBe(1);
    expect(observed[4].warm).toEqual({ id: warmId2, seq: 2, sealAfter: true });

    // Turn 5 (post-media): MUST cold-start with seq=1 and a brand-new warm id!
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 16, time: ts + 6,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '看图之后继续聊' } }],
    });
    await waitFor(() => onebot.sent.length === 5);

    expect(observed[5].warm?.seq).toBe(1);
    expect(observed[5].warm?.id).not.toBe(warmId2);

    // DM warm slot: 2 consecutive allowlisted private messages advance seq=1 -> seq=2 incrementally
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 7001, message_id: 20, time: ts + 7,
      sender: { nickname: '云纪' }, message: [{ type: 'text', data: { text: '私聊第一句' } }],
    });
    await waitFor(() => onebot.sent.length === 6);
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 7001, message_id: 21, time: ts + 8,
      sender: { nickname: '云纪' }, message: [{ type: 'text', data: { text: '私聊第二句' } }],
    });
    await waitFor(() => onebot.sent.length === 7);

    const dmTurns = observed.filter(o => o.senderKey === 'qqmote.dm');
    expect(dmTurns).toHaveLength(2);
    expect(dmTurns[0].warm?.seq).toBe(1);
    expect(dmTurns[1].warm).toEqual({ id: dmTurns[0].warm!.id, seq: 2 });
    expect(dmTurns[1].text).not.toContain('私聊第一句');
    expect(dmTurns[1].text).toContain('私聊第二句');

    const push = (id: number, user: number, message: unknown[]) => onebot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: user, message_id: id,
      time: ts + 9, sender: { card: '甲' }, message,
    });
    const pic = (name: string) => ({ type: 'image', data: { url: `https://multimedia.nt.qq.com.cn/${name}.png` } });
    const at = { type: 'at', data: { qq: '90001' } };
    push(30, 5002, [pic('other')]);
    push(31, 5001, [at]);
    await waitFor(() => onebot.sent.length === 8);
    expect(observed.at(-1)?.blobs).toBe(0);
    push(32, 5001, [pic('mine')]);
    push(33, 5002, [pic('other2')]);
    push(34, 5001, [{ type: 'text', data: { text: '这里出错了' } }]);
    await waitFor(() => onebot.sent.length === 9);
    expect(observed.at(-1)).toMatchObject({ blobs: 1, warm: { sealAfter: true, seq: 1 } });
    expect(observed.at(-1)?.text).toContain('原因=followup');
    expect(observed.at(-1)?.text).toContain('这里出错了');
    expect(downloads.map(s => s.split('/').at(-1))).toEqual(['warm-seal-test.png', 'mine.png']);
    push(35, 5001, [at]);
    await waitFor(() => onebot.sent.length === 10);
    expect(observed.at(-1)?.blobs).toBe(0);
    push(36, 5001, [pic('missing')]);
    await waitFor(() => downloads.some(url => url.endsWith('/missing.png')));
    push(37, 5002, [at, { type: 'text', data: { text: '下一轮' } }]);
    await waitFor(() => onebot.sent.length === 11);
    expect(observed.at(-1)?.text).toContain('下一轮');
    expect(observed.filter(o => o.text.includes('原因=followup'))).toHaveLength(1);

    // Monitor feed hides transient warmReset probes and has ZERO 'failed' rows,
    // while the underlying archive store still records the paired qqmote.result for clean recover().
    const feed = await world.webUi('zh').invoke!('channels', 'feed', ['', null, '']) as {
      rows: Array<{ state: string; warmReset?: boolean }>;
    };
    expect(feed.rows.some(r => r.state === 'failed')).toBe(false);
    expect(feed.rows.some(r => r.warmReset === true)).toBe(false);
    expect(events.some(e => {
      const trace = e.meta?.trace as { state?: string; warmReset?: boolean } | undefined;
      return trace?.warmReset === true && trace?.state === 'cancelled';
    })).toBe(true);
  });
});
