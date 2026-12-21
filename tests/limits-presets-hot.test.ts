import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { coerceGroupValues, readGroupValues } from 'cortico/core/config-schema.ts';
import { CORE_DEFAULTS } from 'cortico/core/config.ts';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import {
  applyLimitPresetToLimits, connection, DEFAULT_LIMITS, detectLimitPreset, limitsConfigGroup,
  QQMOTE_DEFAULTS, resolveEffectiveGroupLimits, resolveGroupLimits, SCENE_DEFAULTS, serializeGroupLimits,
  type Limits,
} from '../src/config.ts';
import { formatQuotaStatusLines } from '../src/limit-presets.ts';
import { ChatLimits, WakeBudget } from '../src/limits.ts';
import definition from '../src/index.ts';
import zh from '../src/locales/zh.json' with { type: 'json' };
import { QQMoteWorld } from '../src/world.ts';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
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

function baseLimits(patch: Partial<Limits> = {}): Limits {
  return {
    ...DEFAULT_LIMITS,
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

async function startMockOneBot() {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(r => wss.once('listening', r));
  const port = (wss.address() as { port: number }).port;
  const sockets = new Set<WebSocket>();
  const sent: Array<{ action: string; params: Record<string, unknown> }> = [];
  let seq = 500;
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
            { group_id: 1001, group_name: '公开大群' },
            { group_id: 2002, group_name: '亲友小群' },
          ],
          echo: frame.echo,
        }));
      } else if (frame.action === 'get_friend_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [], echo: frame.echo }));
      } else if (frame.action === 'send_group_msg' || frame.action === 'send_private_msg') {
        sent.push({ action: frame.action, params: frame.params });
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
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
  };
}

describe('limits hot-reload schema, presets, and per-group overrides', () => {
  it('marks every worlds.qqmote.limits.* and groupLimits field as x-hot: true while keeping default 12', () => {
    expect(QQMOTE_DEFAULTS.limits.maxSendsPer5Minutes).toBe(12);
    expect(QQMOTE_DEFAULTS.groupLimits).toBe('');
    const group = limitsConfigGroup(zh);
    const props = Object.entries(group.schema.properties);
    expect(props.length).toBe(17);
    for (const [, prop] of props) {
      expect(prop['x-hot']).toBe(true);
    }
    expect(group.schema.properties['worlds.qqmote.groupLimits']).toMatchObject({ type: 'string', 'x-hot': true });

    const cfg = {
      ...definition.defaults(),
      wsUrl: 'ws://127.0.0.1:15000',
      groupIds: '1001',
      groupLimits: {
        '2002': { preset: 'quiet' as const },
        '1001': { preset: 'custom' as const, maxSendsPer5Minutes: 18, maxGroupPer10Minutes: 30 },
      },
    };
    expect(() => connection(cfg)).not.toThrow();
    expect(typeof cfg.groupLimits).toBe('string');
    const serialized = serializeGroupLimits({
      '1001': { preset: 'custom', maxSendsPer5Minutes: 18, maxGroupPer10Minutes: 30 },
      '2002': { preset: 'quiet' },
    });
    expect(cfg.groupLimits).toBe(serialized);
    const hostCfg = { ...CORE_DEFAULTS, worlds: { qqmote: cfg } };
    expect(readGroupValues(hostCfg, group)['worlds.qqmote.groupLimits']).toBe(serialized);
    expect(coerceGroupValues(group, { 'worlds.qqmote.groupLimits': serialized })).toEqual({
      values: { 'worlds.qqmote.groupLimits': serialized },
    });
  });

  it('detects and applies quiet/daily/active/custom presets and validates groupLimits strictly', () => {
    expect(detectLimitPreset(DEFAULT_LIMITS)).toBe('daily');
    const quiet = applyLimitPresetToLimits(DEFAULT_LIMITS, 'quiet');
    expect(quiet.maxSendsPer5Minutes).toBe(6);
    expect(detectLimitPreset(quiet)).toBe('quiet');
    const active = applyLimitPresetToLimits(DEFAULT_LIMITS, 'active');
    expect(active.maxSendsPer5Minutes).toBe(24);
    expect(detectLimitPreset(active)).toBe('active');
    expect(detectLimitPreset({ ...DEFAULT_LIMITS, maxSendsPer5Minutes: 15 })).toBe('custom');
    expect(detectLimitPreset({ ...DEFAULT_LIMITS, maxDaily: 10 })).toBe('custom');

    expect(resolveGroupLimits('')).toEqual({});
    expect(resolveGroupLimits(undefined)).toEqual({});
    expect(resolveGroupLimits('{"2002":{"preset":"quiet"}}')).toEqual({ '2002': { preset: 'quiet' } });
    expect(() => resolveGroupLimits('{bad')).toThrow();
    expect(() => resolveGroupLimits('[]')).toThrow();
    expect(() => resolveGroupLimits({ bad: { preset: 'quiet' } })).toThrow();
    expect(() => resolveGroupLimits({ '1001': { preset: 'turbo' } })).toThrow();
    expect(() => resolveGroupLimits({ '1001': { preset: 'custom', maxSendsPer5Minutes: 0 } })).toThrow();

    const effQuiet = resolveEffectiveGroupLimits(DEFAULT_LIMITS, { preset: 'quiet' });
    expect(effQuiet.maxSendsPer5Minutes).toBe(6);
    const effCustom = resolveEffectiveGroupLimits(DEFAULT_LIMITS, {
      preset: 'custom',
      maxSendsPer5Minutes: 30,
      maxGroupPer10Minutes: 50,
    });
    expect(effCustom.maxSendsPer5Minutes).toBe(30);
    expect(effCustom.maxGlobalPerMinute).toBeGreaterThanOrEqual(25);
  });

  it('formats exact 4-line Chinese quota text at 11/12 and tracks hot-lowered recovery + partial/block reasons', () => {
    const t0 = Date.parse('2026-12-21T03:00:00+08:00');
    let current = baseLimits({ maxSendsPer5Minutes: 12 });
    const guard = new ChatLimits(() => current, 'Asia/Shanghai', () => {});
    for (let i = 0; i < 11; i++) {
      expect(guard.claimSend(t0 + i * 1000)).toBe(true);
    }
    const snap11 = guard.sendWindowSnapshot(t0 + 292_000);
    expect(snap11).toMatchObject({ limit: 12, used: 11, attempted: 11, reserved: 0, remaining: 1, nextRecoverMs: 8000, autoMergeSingleBubble: true });
    const formatted = formatQuotaStatusLines(zh, snap11, { isDm: false, splitBubbles: true, nowMs: t0 + 292_000 });
    expect(formatted.tone).toBe('warn');
    expect(formatted.header).toBe('本群发送额度：11 / 12');
    expect(formatted.lines).toEqual([
      '最近 5 分钟内已尝试发送 11 条消息。',
      '下一个发送名额将在 8 秒后恢复。',
      '当前剩余 1 个名额，将自动合并聊天气泡。',
    ]);

    // Hot-lower from 12 to 6 while 11 sends are in the 5-min window:
    // used=11, limit=6 => recoverIdx = 11 - 6 = 5 => sends[5] + 5m - now = (t0 + 5000 + 300000) - (t0 + 292000) = 13000ms
    current = baseLimits({ maxSendsPer5Minutes: 6 });
    const lowered = guard.sendWindowSnapshot(t0 + 292_000);
    expect(lowered).toMatchObject({ limit: 6, used: 11, remaining: 0, block: 'send', nextRecoverMs: 13_000 });
    expect(guard.reserveSend(1, t0 + 292_000)).toEqual({ ok: false, reason: 'send' });
    guard.notePartial('cancelled', t0 + 291_000);
    const withNotes = guard.sendWindowSnapshot(t0 + 292_000);
    expect(withNotes.lastBlockReason).toBe('send');
    expect(withNotes.lastPartialReason).toBe('cancelled');
    const noteFmt = formatQuotaStatusLines(zh, withNotes, { isDm: false, splitBubbles: true, nowMs: t0 + 292_000 });
    expect(noteFmt.tone).toBe('danger');
    expect(noteFmt.notes.some(n => n.includes('5 分钟发送达上限'))).toBe(true);
    expect(noteFmt.notes.some(n => n.includes('已取消'))).toBe(true);

    guard.reset();
    const afterReset = guard.sendWindowSnapshot(t0 + 292_000);
    expect(afterReset).toMatchObject({ used: 0, remaining: 6 });
    expect(afterReset.lastBlockReason).toBeUndefined();
    expect(afterReset.lastPartialReason).toBeUndefined();

    // WakeBudget hot-reload
    let bLimits = baseLimits({ maxGlobalPer5Sec: 1, maxGlobalPerMinute: 1 });
    const budget = new WakeBudget(() => bLimits);
    expect(budget.reserve('t1', t0)).toBe(true);
    budget.submitted('t1', t0);
    expect(budget.full(t0 + 100)).toBe(true);
    bLimits = baseLimits({ maxGlobalPer5Sec: 5, maxGlobalPerMinute: 5 });
    expect(budget.full(t0 + 100)).toBe(false);
  });

  it('applies per-group overrides and hot limit updates live without restarting World (standard mode)', async () => {
    const onebot = await startMockOneBot();
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-hot-limits-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode: 'standard',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '1001',
      listenGroups: ['1001', '2002'],
      wakeWords: '猫猫',
      backfill: false,
      scene: { ...SCENE_DEFAULTS, splitBubbles: false },
      limits: baseLimits({ maxSendsPer5Minutes: 12 }),
      groupLimits: serializeGroupLimits({
        '2002': { preset: 'custom', maxSendsPer5Minutes: 6, maxGroupPer10Minutes: 20, maxPer180Sec: 20, minIntervalSec: 0 },
      }),
    });

    let cursor = 0;
    const delivered: EventEnvelope[] = [];
    const host = {
      store: { latestCursor: () => cursor, get: () => undefined, range: () => [] },
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const { blobs: _b, ...rest } = input;
        const ev: EventEnvelope = {
          ...rest, origin: input.origin ?? 'external', run: 'run-hot', cursor: ++cursor,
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
    });
    cleanups.push(() => world.stop());
    await world.start(host);

    const sendGroupTurn = async (groupId: number, msgId: number, replyText: string) => {
      const before = delivered.length;
      onebot.pushGroup(groupId, msgId, `猫猫 消息${msgId}`);
      await waitFor(() => delivered.length > before);
      const ev = delivered[delivered.length - 1];
      world.onEventsSettled([ev], 'delivered');
      const turn = (ev.meta?.scene as { wakeId: string }).wakeId;
      await world.tools()[0].handler({ turn, text: replyText }, { role: 'main', log: nullLogger() });
      world.onTurnEnded();
    };

    // Group 2002 is overridden to custom cap 6 — send 6 replies and confirm it blocks
    for (let i = 1; i <= 6; i++) await sendGroupTurn(2002, i, '收到');
    const deliveredBeforeBlock = delivered.length;
    onebot.pushGroup(2002, 7, '猫猫 第七条');
    await new Promise(r => setTimeout(r, 120));
    expect(delivered).toHaveLength(deliveredBeforeBlock);

    // Group 1001 still uses global default 12 — send 1 reply freely
    await sendGroupTurn(1001, 101, '一群正常');

    const getWindows = async () => await world.webUi('zh').invoke!('tuning', 'limitWindows', []) as {
      channels: Array<{ kind: string; id: string; preset: string; overridden: boolean; window: { used: number; limit: number; remaining: number; block?: string } }>;
    };
    const beforeHot = await getWindows();
    expect(beforeHot.channels.find(c => c.id === '2002')).toMatchObject({
      preset: 'custom', overridden: true, window: { used: 6, limit: 6, remaining: 0, block: 'send' },
    });
    expect(beforeHot.channels.find(c => c.id === '1001')).toMatchObject({
      overridden: false, window: { used: 1, limit: 12, remaining: 11 },
    });

    // Hot-update group 2002 to custom 24 and group 1001 to 'quiet' preset (6) WITHOUT restarting World!
    ctx.cfg.groupLimits = serializeGroupLimits({
      '1001': { preset: 'quiet' },
      '2002': { preset: 'custom', maxSendsPer5Minutes: 24, maxGroupPer10Minutes: 40, maxPer180Sec: 20, minIntervalSec: 0 },
    });
    const afterHot = await getWindows();
    expect(afterHot.channels.find(c => c.id === '1001')).toMatchObject({
      preset: 'quiet', overridden: true, window: { used: 1, limit: 6, remaining: 5 },
    });
    expect(afterHot.channels.find(c => c.id === '2002')).toMatchObject({
      preset: 'custom', overridden: true, window: { used: 6, limit: 24, remaining: 18 },
    });

    // Group 2002 immediately accepts msg #8 with no restart!
    await sendGroupTurn(2002, 8, '热生效成功');
    const afterSend = await getWindows();
    expect(afterSend.channels.find(c => c.id === '2002')?.window).toMatchObject({ used: 7, limit: 24, remaining: 17 });
  });
});
