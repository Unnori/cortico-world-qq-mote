import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { coerceGroupValues, readGroupValues } from 'cortico/core/config-schema.ts';
import { CORE_DEFAULTS } from 'cortico/core/config.ts';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import {
  connection, limitsConfigGroup, QQMOTE_DEFAULTS, resolveLimitsConfig, SCENE_DEFAULTS,
  type Limits,
} from '../src/config.ts';
import definition from '../src/index.ts';
import { ChatLimits } from '../src/limits.ts';
import { StickerLibrary } from '../src/stickers.ts';
import zh from '../src/locales/zh.json' with { type: 'json' };
import { QQMoteWorld } from '../src/world.ts';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function waitFor(cond: () => boolean, timeoutMs = 4_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() > deadline) return reject(new Error('waitFor timeout'));
      setTimeout(tick, 15);
    };
    tick();
  });
}

function textOf(params: Record<string, unknown>): string {
  const segs = params.message as Array<{ type: string; data: { text?: string } }>;
  return segs.filter(s => s.type === 'text').map(s => s.data.text ?? '').join('');
}

function baseLimits(patch: Partial<Limits> = {}): Limits {
  return {
    ...QQMOTE_DEFAULTS.limits,
    minIntervalSec: 0,
    repeatSec: 0,
    maxQuickFollows: 10,
    maxPer180Sec: 100,
    maxPer40Minutes: 100,
    maxGroupPer10Minutes: 100,
    maxGlobalPer5Sec: 100,
    maxGlobalPerMinute: 100,
    maxSendsPer5Minutes: 12,
    ...patch,
  };
}

function seedSticker(botDir: string) {
  const dir = join(botDir, 'worlds', 'qqmote', 'stickers');
  mkdirSync(dir, { recursive: true });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  writeFileSync(join(dir, 'ok.png'), png);
  const lib = new StickerLibrary(botDir);
  lib.save(lib.scan().revision, 'ok.png', { tags: ['开心'], desc: '开心的表情', tone: 'cute' });
  lib.close();
}

async function startMockOneBot(opts?: {
  onSend?: (action: string, params: Record<string, unknown>, count: number) => 'ok' | 'reject' | 'unknown';
}) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(r => wss.once('listening', r));
  const port = (wss.address() as { port: number }).port;
  const sockets = new Set<WebSocket>();
  const sent: Array<{ action: string; params: Record<string, unknown> }> = [];
  let seq = 100;
  wss.on('connection', ws => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 90001 }, echo: frame.echo }));
      } else if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({
          status: 'ok', retcode: 0,
          data: [
            { group_id: 1001, group_name: '测试一群' },
            { group_id: 2002, group_name: '测试二群' },
          ],
          echo: frame.echo,
        }));
      } else if (frame.action === 'get_friend_list') {
        ws.send(JSON.stringify({
          status: 'ok', retcode: 0,
          data: [{ user_id: 7001, nickname: '小友' }],
          echo: frame.echo,
        }));
      } else if (frame.action === 'send_group_msg' || frame.action === 'send_private_msg') {
        const idx = sent.length;
        sent.push({ action: frame.action, params: frame.params });
        const mode = opts?.onSend?.(frame.action, frame.params, idx) ?? 'ok';
        if (mode === 'reject') {
          ws.send(JSON.stringify({ status: 'failed', retcode: 100, message: 'rejected', echo: frame.echo }));
        } else if (mode === 'unknown') {
          // Intentionally drop ack / simulate timeout or bad response? Send invalid retcode?
          ws.send(JSON.stringify({ status: 'failed', retcode: 1200, message: 'timeout', echo: frame.echo }));
        } else {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
        }
      }
    });
  });
  cleanups.push(() => new Promise<void>(r => {
    for (const ws of sockets) ws.terminate();
    wss.close(() => r());
  }));
  return {
    url: `ws://127.0.0.1:${port}`,
    sent,
    pushGroup(groupId: number, msgId: number, text: string, userId = 5001) {
      for (const ws of sockets) {
        ws.send(JSON.stringify({
          post_type: 'message', message_type: 'group', group_id: groupId, user_id: userId,
          message_id: msgId, time: Math.floor(Date.now() / 1000),
          sender: { card: `U${userId}` }, message: [{ type: 'text', data: { text } }],
        }));
      }
    },
    pushPrivate(userId: number, msgId: number, text: string) {
      for (const ws of sockets) {
        ws.send(JSON.stringify({
          post_type: 'message', message_type: 'private', user_id: userId,
          message_id: msgId, time: Math.floor(Date.now() / 1000),
          sender: { nickname: `P${userId}` }, message: [{ type: 'text', data: { text } }],
        }));
      }
    },
  };
}

describe('ChatLimits.reserveSend unit & boundary regressions', () => {
  it('handles 10/12 split, 11/12 merge, 12/12 reject, limit=1, concurrent race, failure/cancel release, conflict/backoff, and window expiry', () => {
    const t0 = Date.parse('2026-12-21T01:00:00+08:00');
    const guard = new ChatLimits(baseLimits({ maxSendsPer5Minutes: 12, muteOnConflict: true }), 'Asia/Shanghai', () => {});

    // Fill 10/12
    for (let i = 0; i < 10; i++) expect(guard.claimSend(t0 + i * 1000)).toBe(true);
    expect(guard.sendWindowSnapshot(t0 + 10_000)).toMatchObject({ limit: 12, attempted: 10, reserved: 0, remaining: 2, autoMergeSingleBubble: false });

    // Concurrent race at 10/12: first atomically reserves 2 slots; second sees 0 free!
    const rA = guard.reserveSend(2, t0 + 10_000);
    expect(rA.ok).toBe(true);
    if (!rA.ok) throw Error('expected grant');
    expect(rA.granted).toBe(2);
    expect(guard.sendWindowSnapshot(t0 + 10_000)).toMatchObject({ attempted: 10, reserved: 2, remaining: 0, block: 'send' });
    expect(guard.reserveSend(1, t0 + 10_100)).toEqual({ ok: false, reason: 'send' });

    // First bubble fails/rejected after beginAttempt -> attempt #11 recorded, unattempted slot #12 released!
    expect(rA.lease.beginAttempt(t0 + 10_200)).toEqual({ ok: true });
    rA.lease.release();
    rA.lease.release(); // idempotent double release must not corrupt count
    expect(guard.sendWindowSnapshot(t0 + 10_300)).toMatchObject({ attempted: 11, reserved: 0, remaining: 1, autoMergeSingleBubble: true });

    // At 11/12: requesting 2 degrades to 1 (single-bubble auto-merge)
    const rB = guard.reserveSend(2, t0 + 11_000);
    expect(rB.ok && rB.granted === 1).toBe(true);
    if (!rB.ok) throw Error('expected grant 1');
    // Second concurrent send at 11/12 is denied
    expect(guard.reserveSend(1, t0 + 11_050)).toEqual({ ok: false, reason: 'send' });
    expect(rB.lease.beginAttempt(t0 + 11_100)).toEqual({ ok: true });
    rB.lease.release();

    // At 12/12: rejected completely
    expect(guard.reserveSend(1, t0 + 12_000)).toEqual({ ok: false, reason: 'send' });
    expect(guard.stats.attempts).toBe(12);

    // Sliding 5-minute window expiry & recovery:
    // At t0 + 300_000, first slot (t0) expires -> remaining === 1
    expect(guard.sendWindowSnapshot(t0 + 300_000)).toMatchObject({ attempted: 11, remaining: 1, autoMergeSingleBubble: true });
    // At t0 + 301_000, second slot (t0 + 1000) expires -> remaining === 2 (split resumes!)
    const rC = guard.reserveSend(2, t0 + 301_000);
    expect(rC.ok && rC.granted === 2).toBe(true);
    if (!rC.ok) throw Error('expected grant 2');

    // Conflict protection triggered during pause blocks bubble 2 and releases reservation
    expect(rC.lease.beginAttempt(t0 + 301_100)).toEqual({ ok: true });
    for (const delta of [301_200, 301_300, 301_400]) guard.recordConflict(t0 + delta);
    expect(rC.lease.beginAttempt(t0 + 301_500)).toEqual({ ok: false, reason: 'conflict' });
    rC.lease.release();
    expect(guard.sendWindowSnapshot(t0 + 301_600).reserved).toBe(0);

    // Backoff triggered during pause blocks bubble 2 and releases reservation
    const backGuard = new ChatLimits(baseLimits({ maxSendsPer5Minutes: 4 }), 'Asia/Shanghai', () => {});
    const rD = backGuard.reserveSend(2, t0);
    expect(rD.ok && rD.granted === 2).toBe(true);
    if (!rD.ok) throw Error('expected grant');
    expect(rD.lease.beginAttempt(t0 + 100)).toEqual({ ok: true });
    backGuard.backoff = true;
    expect(rD.lease.beginAttempt(t0 + 200)).toEqual({ ok: false, reason: 'backoff' });
    rD.lease.release();
    expect(backGuard.sendWindowSnapshot(t0 + 300)).toMatchObject({ attempted: 1, reserved: 0, block: 'backoff' });

    // Limit = 1 still allows a complete single-bubble reply
    const oneGuard = new ChatLimits(baseLimits({ maxSendsPer5Minutes: 1 }), 'Asia/Shanghai', () => {});
    const rOne = oneGuard.reserveSend(2, t0);
    expect(rOne.ok && rOne.granted === 1).toBe(true);
    if (rOne.ok) {
      expect(rOne.lease.beginAttempt(t0)).toEqual({ ok: true });
      rOne.lease.release();
    }
    expect(oneGuard.reserveSend(1, t0 + 1000)).toEqual({ ok: false, reason: 'send' });
  });

  it('migrates partial/legacy limits configs safely while preserving default 12 and rejecting invalid values', () => {
    expect(QQMOTE_DEFAULTS.limits.maxSendsPer5Minutes).toBe(12);
    const migrated = resolveLimitsConfig({ maxSendsPer5Minutes: 6 });
    expect(migrated).toEqual({ ...QQMOTE_DEFAULTS.limits, maxSendsPer5Minutes: 6 });
    expect(resolveLimitsConfig(undefined)).toEqual(QQMOTE_DEFAULTS.limits);
    expect(() => resolveLimitsConfig({ maxSendsPer5Minutes: 0 })).toThrow();
    expect(() => resolveLimitsConfig({ backoffBaseSec: 100, backoffMaxSec: 10 })).toThrow();

    const cfg = { ...definition.defaults(), wsUrl: 'ws://127.0.0.1:15000', groupIds: '1001' };
    cfg.limits = { maxSendsPer5Minutes: 7 } as Limits;
    expect(() => connection(cfg)).not.toThrow();
    expect(cfg.limits.maxSendsPer5Minutes).toBe(7);
    expect(cfg.limits.maxPer180Sec).toBe(QQMOTE_DEFAULTS.limits.maxPer180Sec);

    const group = limitsConfigGroup(zh);
    const hostCfg = { ...CORE_DEFAULTS, worlds: { qqmote: cfg } };
    expect(readGroupValues(hostCfg, group)['worlds.qqmote.limits.maxSendsPer5Minutes']).toBe(7);
    expect(coerceGroupValues(group, { 'worlds.qqmote.limits.maxSendsPer5Minutes': 7 })).toEqual({
      values: { 'worlds.qqmote.limits.maxSendsPer5Minutes': 7 },
    });
  });
});

describe('split-bubble and separate-sticker E2E regressions', () => {
  it.each([false, true])('standard mode: split limits, signature and shared account=%s', async shared => {
    const onebot = await startMockOneBot();
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-std-split-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode: 'standard',
      sharedAccount: { enabled: shared, label: '号主' },
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001', '2002'],
      wakeWords: '猫猫',
      backfill: false,
      dm: { enabled: true, allowUsers: '7001', maxPer10Minutes: 50, backfill: false },
      scene: { ...SCENE_DEFAULTS, splitBubbles: true },
      signature: { enabled: true, position: 'suffix', mode: 'static', text: '~喵', separator: 'space', applyToDm: true, remoteUrl: '' },
      limits: baseLimits({ maxSendsPer5Minutes: 12 }),
    });

    let cursor = 0;
    const delivered: EventEnvelope[] = [];
    const host = {
      store: { latestCursor: () => cursor, get: () => undefined, range: () => [] },
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const { blobs: _b, ...rest } = input;
        const ev: EventEnvelope = {
          ...rest, origin: input.origin ?? 'external', run: 'run-std', cursor: ++cursor,
          contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
        };
        if (ev.contextDelivery === 'deliver') delivered.push(ev);
        return ev;
      },
      pushDeferred: async () => ({}),
      blob: { put: async () => ({ handle: 'b1', mime: 'image/jpeg', bytes: 0, fallbackText: '' }), get: async () => null },
      reportUsage: () => {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true },
      log: nullLogger(),
    } as unknown as WorldHost;

    let world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 50, reconnectMaxMs: 100,
      burst: { normalMs: 5, bareMs: 10, maxMs: 20 },
      bubbleSplitPauseMs: 5,
    });
    await world.start(host);
    try {
      const sendGroupTurn = async (groupId: number, msgId: number, replyText: string) => {
        const before = delivered.length;
        onebot.pushGroup(groupId, msgId, `猫猫 第${msgId}条`);
        await waitFor(() => delivered.length > before);
        const ev = delivered[delivered.length - 1];
        world.onEventsSettled([ev], 'delivered');
        const turn = (ev.meta?.scene as { wakeId: string }).wakeId;
        const out = await world.tools()[0].handler({ turn, text: replyText }, { role: 'main', log: nullLogger() });
        world.onTurnEnded();
        return typeof out === 'string' ? { text: out, failed: false } : out;
      };

      if (shared) {
        const action = '（点头）这事我知道。明天我来负责就好了。';
        await sendGroupTurn(1001, 1, action);
        expect(onebot.sent).toHaveLength(1);
        expect(textOf(onebot.sent[0].params)).toBe(`${action} ~喵`);
        return;
      }
      // Use 9 single-bubble sends on group 1001
      for (let i = 1; i <= 9; i++) {
        const r = await sendGroupTurn(1001, i, '收到啦');
        expect(r.failed).not.toBe(true);
      }
      expect(onebot.sent).toHaveLength(9);

      // 10/12 -> Wait, do 10th single send, leaving 2 slots (10/12 used):
      await sendGroupTurn(1001, 10, '收到十');
      expect(onebot.sent).toHaveLength(10);

      // With 2 slots remaining (10/12 used), 2-sentence reply splits cleanly into 2 bubbles!
      const splitReply = '第一句问候已经准备好啦！第二句紧接着跟上完整补充。';
      const splitRes = await sendGroupTurn(1001, 11, splitReply);
      expect(splitRes.failed).not.toBe(true);
      expect(splitRes.text).not.toContain('第二条未送达');
      expect(onebot.sent).toHaveLength(12);
      expect(textOf(onebot.sent[10].params)).toBe('第一句问候已经准备好啦！');
      expect(textOf(onebot.sent[11].params)).toBe('第二句紧接着跟上完整补充。 ~喵');

      // Now 12/12 used on group 1001 -> wake is gated cleanly (no delivery, no send)
      const deliveredBeforeBlock = delivered.length;
      onebot.pushGroup(1001, 12, '猫猫 应该被拦下');
      await new Promise(r => setTimeout(r, 150));
      expect(delivered).toHaveLength(deliveredBeforeBlock);
      expect(onebot.sent).toHaveLength(12);

      // Group 2002 is isolated and unaffected by group 1001 hitting 12/12
      const g2 = await sendGroupTurn(2002, 21, '二群正常回复');
      expect(g2.failed).not.toBe(true);
      expect(onebot.sent).toHaveLength(13);

      // DM 7001 is isolated and auto-merges at 11/12 (with signature preserved)
      const sendDmTurn = async (msgId: number, replyText: string) => {
        const before = delivered.length;
        onebot.pushPrivate(7001, msgId, `私聊第${msgId}条`);
        await waitFor(() => delivered.length > before);
        const ev = delivered[delivered.length - 1];
        world.onEventsSettled([ev], 'delivered');
        const turn = (ev.meta?.scene as { wakeId: string }).wakeId;
        const out = await world.tools()[0].handler({ turn, text: replyText }, { role: 'main', log: nullLogger() });
        world.onTurnEnded();
        return typeof out === 'string' ? { text: out, failed: false } : out;
      };
      for (let i = 1; i <= 11; i++) await sendDmTurn(100 + i, '好呀');
      const dmMerged = await sendDmTurn(112, splitReply);
      expect(dmMerged.failed).not.toBe(true);
      expect(dmMerged.text).not.toContain('第二条未送达');
      expect(textOf(onebot.sent.at(-1)!.params)).toBe(`${splitReply} ~喵`);
    } finally {
      await world.stop();
    }

    // Restart with custom maxSendsPer5Minutes=1 -> still sends complete 2-sentence reply in 1 bubble
    Object.assign(ctx.cfg, { limits: baseLimits({ maxSendsPer5Minutes: 1 }) });
    world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 50, reconnectMaxMs: 100,
      burst: { normalMs: 5, bareMs: 10, maxMs: 20 },
      bubbleSplitPauseMs: 5,
    });
    cleanups.push(() => world.stop());
    await world.start(host);
    const beforeRestart = delivered.length;
    onebot.pushGroup(1001, 201, '猫猫 上限1测试');
    await waitFor(() => delivered.length > beforeRestart);
    const evR = delivered[delivered.length - 1];
    world.onEventsSettled([evR], 'delivered');
    const turnR = (evR.meta?.scene as { wakeId: string }).wakeId;
    const sentBefore = onebot.sent.length;
    const resR = await world.tools()[0].handler(
      { turn: turnR, text: '第一句问候已经准备好啦！第二句紧接着跟上完整补充。' },
      { role: 'main', log: nullLogger() },
    );
    world.onTurnEnded();
    expect(typeof resR === 'string' ? false : resR.failed).not.toBe(true);
    expect(onebot.sent).toHaveLength(sentBefore + 1);
    expect(textOf(onebot.sent.at(-1)!.params)).toBe('第一句问候已经准备好啦！第二句紧接着跟上完整补充。 ~喵');
  });

  it.each([false, true])('single-core group & DM: text integrity, sticker priority and shared account=%s', async shared => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-sc-split-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    seedSticker(ctx.botDir);

    let failSecondBubbleCancel = false;
    const onebot = await startMockOneBot();
    Object.assign(ctx.cfg, {
      chatMode: 'isolated',
      sharedAccount: { enabled: shared, label: '号主' },
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001'],
      wakeWords: '小尘',
      backfill: false,
      dm: { enabled: true, allowUsers: '7001', maxPer10Minutes: 50, backfill: false },
      scene: { ...SCENE_DEFAULTS, splitBubbles: true },
      stickers: { ...QQMOTE_DEFAULTS.stickers, enabled: true, minTextGap: 0, deliveryMode: 'separate' },
      limits: baseLimits({ maxSendsPer5Minutes: 3 }),
    });

    const offer = {
      source: 'persona', type: 'persona.chat_turn', senderKey: 'persona.chat_turn',
      origin: 'internal' as const, contextDelivery: 'archive-only' as const,
      text: 'chat-turn/1', ts: new Date().toISOString(),
      meta: { protocol: 'chat-turn', v: 1, offer: 'offer-1', capabilities: ['history', 'receipt', 'skip', 'stickers'] },
    };
    let cursor = 0;
    const storeEvents: EventEnvelope[] = [];
    const deliveries: string[] = [];
    let plannedText = '第一句问候已经准备好啦！第二句紧接着跟上完整补充。';
    let plannedSticker: string | undefined;
    let world!: QQMoteWorld;

    const host = {
      store: {
        latestCursor: () => cursor,
        get: (c: number) => storeEvents.find(e => e.cursor === c),
        range: (q?: { source?: string; senderKey?: string; origin?: string; fromCursor?: number; toCursor?: number; limit?: number }) => {
          let out = storeEvents.filter(e =>
            (!q?.source || e.source === q.source)
            && (!q?.senderKey || e.senderKey === q.senderKey)
            && (!q?.origin || e.origin === q.origin)
            && (q?.fromCursor === undefined || e.cursor >= q.fromCursor)
            && (q?.toCursor === undefined || e.cursor <= q.toCursor));
          if (q?.limit !== undefined) out = out.slice(-q.limit);
          return out;
        },
      },
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const { blobs: _b, ...rest } = input;
        const ev: EventEnvelope = {
          ...rest, origin: input.origin ?? 'external', run: 'run-sc', cursor: ++cursor,
          contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
        };
        storeEvents.push(ev);
        return ev;
      },
      pushDeferred: async () => ({}),
      blob: { put: async () => ({ handle: 'b1', mime: 'image/jpeg', bytes: 0, fallbackText: '' }), get: async () => null },
      reportUsage: () => {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true },
      log: nullLogger(),
      cognition: {
        request: async (req: { brief: string }) => {
          const cmd = JSON.parse(req.brief) as Record<string, unknown>;
          const reply = (obj: object) => ({ text: JSON.stringify({ protocol: 'chat-turn', v: 1, ...obj }) });
          if (cmd.op === 'hello') {
            return reply({ mode: 'isolated', nonce: cmd.nonce, session: 's1', maxSlots: 2, capabilities: ['history', 'receipt', 'skip', 'stickers'] });
          }
          if (cmd.op === 'history') {
            return reply({ historyToken: 'ht1', allowed: true, legacy: false });
          }
          if (cmd.op === 'turn') {
            const ac = new AbortController();
            if (failSecondBubbleCancel) {
              setTimeout(() => ac.abort(), 5);
            }
            const out = await world.tools()[0].handler(
              { turn: cmd.replyTicket, text: plannedText, ...(plannedSticker ? { sticker: plannedSticker } : {}) },
              { role: 'group', log: nullLogger(), signal: ac.signal },
            );
            const txt = typeof out === 'string' ? out : out.text;
            const d = (JSON.parse(txt) as { delivery: string }).delivery;
            deliveries.push(d);
            return reply({ turn: cmd.turn, ok: true, accepted: true, delivery: d, calls: 1, historyToken: 'ht1' });
          }
          return { error: 'unknown' };
        },
      },
    } as unknown as WorldHost;

    world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 50, reconnectMaxMs: 100,
      burst: { normalMs: 5, bareMs: 10, maxMs: 20 },
      bubbleSplitPauseMs: 40,
      stickerSeparatePauseMs: 10,
    });
    cleanups.push(() => world.stop());
    await host.pushEvent(offer, { deliver: false });
    await world.start(host);

    const results = () => storeEvents.filter(e => e.type === 'qqmote.result');
    if (shared) {
      plannedText = '（点头）这事我知道。明天我来负责就好了。';
      onebot.pushGroup(1001, 1, '小尘 谁来负责');
      await waitFor(() => results().length === 1);
      onebot.pushPrivate(7001, 2, '再确认一下');
      await waitFor(() => results().length === 2);
      expect(deliveries).toEqual(['accepted', 'accepted']);
      expect(onebot.sent.map(s => textOf(s.params))).toEqual([plannedText, plannedText]);
      return;
    }

    // 1. With 3/3 slots free, separate sticker consumes 2 slots (body + sticker)
    plannedText = '带表情的正文';
    plannedSticker = '开心';
    onebot.pushGroup(1001, 1, '小尘 发图');
    await waitFor(() => results().length === 1);
    expect(deliveries[0]).toBe('accepted');
    expect(onebot.sent).toHaveLength(2);
    expect(textOf(onebot.sent[0].params)).toBe('带表情的正文');

    // 2. With 1/3 slot left, separate sticker is skipped so body text delivers cleanly (accepted, NOT partial!)
    plannedText = '保住正文';
    plannedSticker = '开心';
    onebot.pushGroup(1001, 2, '小尘 再发图');
    await waitFor(() => results().length === 2);
    expect(deliveries[1]).toBe('accepted');
    expect(onebot.sent).toHaveLength(3);
    expect(textOf(onebot.sent[2].params)).toBe('保住正文');

    // 3. DM 7001 is isolated with 3/3 free; test mid-pause cancel releases unattempted slot 2 and reports partial
    failSecondBubbleCancel = true;
    plannedText = '第一句问候已经准备好啦！第二句紧接着跟上完整补充。';
    plannedSticker = undefined;
    onebot.pushPrivate(7001, 1, '私聊测试');
    await waitFor(() => results().length === 3);
    expect(deliveries[2]).toBe('partial');
    const partialTrace = results().at(-1)?.meta?.trace as { state: string; partialReason?: string };
    expect(partialTrace).toMatchObject({ state: 'partial', partialReason: 'cancelled' });

    // Confirm unattempted reservation slot 2 was released -> DM 7001 still has 2/3 slots free!
    const dmLane = (world as unknown as { single: { dms: Map<string, { limits: ChatLimits }> } }).single.dms.get('7001')!;
    expect(dmLane.limits.sendWindowSnapshot(Date.now())).toMatchObject({ attempted: 1, reserved: 0, remaining: 2 });

    // 4. Send 1 normal DM turn (now 2/3 used -> remaining: 1) then a 2-sentence DM turn to verify single-core auto-merge
    failSecondBubbleCancel = false;
    plannedText = '普通短句';
    onebot.pushPrivate(7001, 2, '私聊二');
    await waitFor(() => results().length === 4);
    expect(deliveries[3]).toBe('accepted');
    expect(dmLane.limits.sendWindowSnapshot(Date.now())).toMatchObject({ attempted: 2, reserved: 0, remaining: 1 });

    const sentBeforeMerge = onebot.sent.length;
    plannedText = '第一句问候已经准备好啦！第二句紧接着跟上完整补充。';
    onebot.pushPrivate(7001, 3, '私聊三');
    await waitFor(() => results().length === 5);
    expect(deliveries[4]).toBe('accepted');
    expect(onebot.sent).toHaveLength(sentBeforeMerge + 1);
    expect(textOf(onebot.sent.at(-1)!.params)).toBe('第一句问候已经准备好啦！第二句紧接着跟上完整补充。');
    expect(dmLane.limits.sendWindowSnapshot(Date.now())).toMatchObject({ attempted: 3, reserved: 0, remaining: 0 });
  });

  it('standard mode: 3-bubble split, prefix signature on first bubble only, shrinkTo(1) merge, and shared-account override', async () => {
    const onebot = await startMockOneBot();
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-std-split3-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode: 'standard',
      sharedAccount: { enabled: false, label: '号主' },
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001'],
      wakeWords: '猫猫',
      backfill: false,
      split: { enabled: true, allowInSharedAccount: false, maxParts: 3, pace: 'none', maxTotalSec: 8 },
      signature: { enabled: true, position: 'prefix', mode: 'static', text: '[AI]', separator: 'space', applyToDm: true, remoteUrl: '' },
      limits: baseLimits({ maxSendsPer5Minutes: 5 }),
    });

    let cursor = 0;
    const delivered: EventEnvelope[] = [];
    const host = {
      store: { latestCursor: () => cursor, get: () => undefined, range: () => [] },
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const { blobs: _b, ...rest } = input;
        const ev: EventEnvelope = {
          ...rest, origin: input.origin ?? 'external', run: 'run-std3', cursor: ++cursor,
          contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
        };
        if (ev.contextDelivery === 'deliver') delivered.push(ev);
        return ev;
      },
      pushDeferred: async () => ({}),
      blob: { put: async () => ({ handle: 'b1', mime: 'image/jpeg', bytes: 0, fallbackText: '' }), get: async () => null },
      reportUsage: () => {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true },
      log: nullLogger(),
    } as unknown as WorldHost;

    const world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 50, reconnectMaxMs: 100,
      burst: { normalMs: 5, bareMs: 10, maxMs: 20 },
      bubbleSplitPauseMs: 5,
    });
    cleanups.push(() => world.stop());
    await world.start(host);

    const sendTurn = async (msgId: number, replyText: string) => {
      const before = delivered.length;
      onebot.pushGroup(1001, msgId, `猫猫 第${msgId}条`);
      await waitFor(() => delivered.length > before);
      const ev = delivered[delivered.length - 1];
      world.onEventsSettled([ev], 'delivered');
      const turn = (ev.meta?.scene as { wakeId: string }).wakeId;
      const out = await world.tools()[0].handler({ turn, text: replyText }, { role: 'main', log: nullLogger() });
      world.onTurnEnded();
      return out;
    };

    // 1. 5/5 free -> 3-line reply splits into 3 bubbles; prefix signature attaches ONLY to bubble 0
    await sendTurn(1, '第一行好了。\n第二行来了。\n第三行收尾。');
    expect(onebot.sent.map(s => textOf(s.params))).toEqual([
      '[AI] 第一行好了',
      '第二行来了',
      '第三行收尾',
    ]);

    // 2. 2/5 free (< 3) -> auto-merges into 1 intact original message and shrinks unused reservation slot
    await sendTurn(2, '甲句好了。\n乙句来了。\n丙句收尾。');
    expect(onebot.sent).toHaveLength(4);
    expect(textOf(onebot.sent[3].params)).toBe('[AI] 甲句好了。\n乙句来了。\n丙句收尾。');

    // 3. Shared account with allowInSharedAccount=true can split into 2 bubbles (prefix only on bubble 0)
    const dir2 = mkdtempSync(join(tmpdir(), 'qqmote-std-shared-split-'));
    cleanups.push(() => rmSync(dir2, { recursive: true, force: true }));
    const onebot2 = await startMockOneBot();
    const ctx2 = fakeWorldContext(definition, { scratchDir: dir2 });
    Object.assign(ctx2.cfg, {
      chatMode: 'standard',
      sharedAccount: { enabled: true, label: '号主' },
      enabled: true,
      wsUrl: onebot2.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001'],
      wakeWords: '猫猫',
      backfill: false,
      split: { enabled: true, allowInSharedAccount: true, maxParts: 3, pace: 'none', maxTotalSec: 8 },
      signature: { enabled: true, position: 'prefix', mode: 'static', text: '[AI]', separator: 'space', applyToDm: true, remoteUrl: '' },
      limits: baseLimits({ maxSendsPer5Minutes: 6 }),
    });
    const delivered2: EventEnvelope[] = [];
    const host2 = {
      ...host,
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const { blobs: _b, ...rest } = input;
        const ev: EventEnvelope = {
          ...rest, origin: input.origin ?? 'external', run: 'run-std-sh', cursor: ++cursor,
          contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
        };
        if (ev.contextDelivery === 'deliver') delivered2.push(ev);
        return ev;
      },
    } as unknown as WorldHost;
    const world2 = new QQMoteWorld(ctx2, undefined, {
      reconnectBaseMs: 50, reconnectMaxMs: 100,
      burst: { normalMs: 5, bareMs: 10, maxMs: 20 },
      bubbleSplitPauseMs: 5,
    });
    cleanups.push(() => world2.stop());
    await world2.start(host2);
    onebot2.pushGroup(1001, 10, '猫猫 共号测试');
    await waitFor(() => delivered2.length > 0);
    const ev2 = delivered2[0];
    world2.onEventsSettled([ev2], 'delivered');
    const turn2 = (ev2.meta?.scene as { wakeId: string }).wakeId;
    await world2.tools()[0].handler({ turn: turn2, text: '先说一句。再补一句。' }, { role: 'main', log: nullLogger() });
    world2.onTurnEnded();
    expect(onebot2.sent.map(s => textOf(s.params))).toEqual(['[AI] 先说一句', '再补一句']);
  });
});
