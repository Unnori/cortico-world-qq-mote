import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import definition from '../src/index.ts';
import { QQMoteWorld } from '../src/world.ts';
import { Monitor } from '../src/monitor.ts';
import { opaqueId } from '../src/scene.ts';

interface MockOneBot {
  url: string;
  sent: Array<{ action: string; params: Record<string, unknown> }>;
  push(frame: Record<string, unknown>): void;
  close(): Promise<void>;
}

async function startMockOneBot(selfId = 90001): Promise<MockOneBot> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => wss.once('listening', resolve));
  const address = wss.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const sockets = new Set<WebSocket>();
  const sent: Array<{ action: string; params: Record<string, unknown> }> = [];
  let seq = 5000;

  wss.on('connection', ws => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: selfId }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({
          status: 'ok', retcode: 0,
          data: [
            { group_id: 10001, group_name: '测试一群' },
            { group_id: 10002, group_name: '测试二群' },
          ],
          echo: frame.echo,
        }));
        return;
      }
      if (frame.action === 'get_friend_list') {
        ws.send(JSON.stringify({
          status: 'ok', retcode: 0,
          data: [{ user_id: 20001, nickname: '小雨', remark: '小雨同学' }],
          echo: frame.echo,
        }));
        return;
      }
      if (frame.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'send_group_msg' || frame.action === 'send_private_msg') {
        sent.push({ action: frame.action, params: frame.params });
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
      }
    });
  });

  return {
    url: `ws://127.0.0.1:${port}`,
    sent,
    push(frame) {
      const payload = JSON.stringify(frame);
      for (const ws of sockets) if (ws.readyState === ws.OPEN) ws.send(payload);
    },
    close: () => new Promise(resolve => {
      for (const ws of sockets) ws.terminate();
      wss.close(() => resolve());
    }),
  };
}

function statefulHost() {
  const events: EventEnvelope[] = [];
  let cursor = 0;
  const host: WorldHost = {
    store: {
      latestCursor: () => cursor,
      get: (c: number) => events.find(e => e.cursor === c),
      range: (q?: { source?: string; limit?: number }) => {
        let out = events.filter(e => !q?.source || e.source === q.source);
        if (q?.limit !== undefined) out = out.slice(-q.limit);
        return out;
      },
    } as unknown as WorldHost['store'],
    pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
      const { blobs: _blobs, ...rest } = input;
      const env: EventEnvelope = {
        ...rest,
        origin: rest.origin ?? 'external',
        cursor: ++cursor,
        run: 'std-run',
        contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
      };
      events.push(env);
      return env;
    },
    drainPendingEvents: async () => [],
    withdrawPending: async () => true,
    modelFacts: { accepts: () => false } as unknown as WorldHost['modelFacts'],
    log: nullLogger(),
  } as unknown as WorldHost;
  return { host, events };
}

async function waitFor(check: () => boolean, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  throw new Error('waitFor timed out');
}

describe('QQMoteWorld 0.7.0 standalone standard compatibility mode (cormini-style stateful Bot)', () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  it('cancels a reply before dispatch when the group is deselected during signing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-revoke-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot();
    cleanups.push(() => onebot.close());
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'standard',
      enabled: true, wsUrl: onebot.url, expectedSelfId: '90001', backfill: false,
      groupIds: '10001', listenGroups: ['10001', '10002'],
    });
    const world = new QQMoteWorld(ctx, undefined, { burst: { normalMs: 0, bareMs: 0 } });
    cleanups.push(() => world.stop());
    const { host, events } = statefulHost();
    await world.start(host);
    const ui = world.webUi();
    const overview = await ui.invoke!('channels', 'overview', []) as { groupsPage: { revision: string } };
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 10002, user_id: 40001,
      message_id: 201, time: Math.floor(Date.now() / 1000), sender: { card: '甲' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '副群呼叫' } }],
    });
    await waitFor(() => events.length === 1);
    world.onEventsSettled([events[0]], 'delivered');
    const turn = (events[0].meta?.scene as { wakeId: string }).wakeId;
    const reply = world.tools()[0].handler({ turn, text: '收到' }, { role: 'main', log: nullLogger() });
    const save = ui.invoke!('channels', 'saveGroups', [overview.groupsPage.revision, ['10001']]);
    expect(await save).toMatchObject({ groupsPage: { selected: ['10001'] } });
    expect(await reply).toMatchObject({ failed: true, text: expect.stringContaining('未发送') });
    expect(onebot.sent).toEqual([]);
  });

  it('recovers legacy primary and same-account group/DM triggers but rejects conflicting accounts', async () => {
    const { host, events } = statefulHost();
    const monitor = new Monitor(host, 'UTC');
    const primary = opaqueId('90001', '10001');
    const account = opaqueId('90001', 'account');
    const scopes = [primary, opaqueId('90001', '10002'), opaqueId('90001', 'dm:20001')];
    for (const [i, scope] of scopes.entries()) {
      await host.pushEvent({
        source: 'qqmote', type: 'qqmote.scene', senderKey: i === 2 ? 'qqmote.dm' : 'qqmote.group',
        ts: new Date().toISOString(), text: '标准现场',
        meta: { triggerKey: opaqueId(scope, 'message:1'), scene: { scope, ...(i ? { accountScope: account } : {}) } },
      });
    }
    const restored = new Map<string, string>();
    await monitor.recover(primary, account, (scope, key) => restored.set(scope, key));
    expect([...restored.entries()]).toEqual(scopes.map(s => [s, opaqueId(s, 'message:1')]));
    expect(events).toHaveLength(3);
    await expect(monitor.recover(primary, opaqueId('90002', 'account'), () => {})).rejects.toThrow(/account/);
    events[1].meta = { ...events[1].meta, accountScope: opaqueId('90002', 'account'), primaryScope: primary, temporary: true };
    await expect(monitor.recover(primary, account, () => {})).rejects.toThrow(/account/);
  });

  it('runs multi-group + DM without cognition, releases on onTurnEnded without handoff, and delivers incremental updates', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-std-compat-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'standard',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '10001',
      listenGroups: ['10001', '10002'],
      backfill: false,
      dm: { enabled: true, allowUsers: '20001', maxPer10Minutes: 20, backfill: false },
      archive: { enabled: true, retentionDays: 7 },
      limits: { ...ctx.cfg.limits, minIntervalSec: 0, repeatSec: 0, maxGlobalPer5Sec: 20, maxGlobalPerMinute: 50 },
    });

    const { host, events } = statefulHost();
    const world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);
    // Allow non-blocking group/friend name fetch to settle
    await new Promise(r => setTimeout(r, 80));

    const tuning = await world.webUi().invoke!('tuning', 'load', []) as { mode: string; digestSupported: boolean };
    expect(tuning.mode).toBe('standard');
    expect(tuning.digestSupported).toBe(false);

    const overview = await world.webUi().invoke!('channels', 'overview', []) as {
      connection: { mode: string; listeningGroups: number; dmCount: number };
      channels: Array<{ id: string; kind: string }>;
    };
    expect(overview.connection.mode).toBe('standard');
    expect(overview.connection.listeningGroups).toBe(2);
    expect(overview.connection.dmCount).toBe(1);
    expect(overview.channels.map(c => c.id)).toEqual(['10001', '10002', '20001']);

    const nowSec = Math.floor(Date.now() / 1000);
    // Push 20 background messages in group 10001, then trigger at nowSec
    for (let i = 1; i <= 20; i++) {
      onebot.push({
        post_type: 'message', message_type: 'group', group_id: 10001, user_id: 30001 + (i % 3),
        message_id: 100 + i, time: nowSec - 25 + i, sender: { card: `群友${i % 3}` },
        message: [{ type: 'text', data: { text: `背景闲聊第${i}条` } }],
      });
    }
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 10001, user_id: 30001,
      message_id: 121, time: nowSec, sender: { card: '阿一' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '首轮测试' } }],
    });

    await waitFor(() => events.length === 1);
    const ev1 = events[0];
    expect(ev1.text).toContain('[QQ群·测试一群]');
    const scene1 = ev1.meta?.scene as { wakeId: string; lines: unknown[] };
    // Initial standard snapshot is capped at 15 lines (not all 21)
    expect(scene1.lines.length).toBe(15);
    expect(ev1.text).not.toContain('背景闲聊第1条');
    expect(ev1.text).toContain('首轮测试');

    world.onEventsSettled([ev1], 'delivered');

    // While group 10001 turn is active, enqueue group 10002 AND DM 20001 simultaneously
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 10002, user_id: 40001,
      message_id: 201, time: nowSec, sender: { card: '二群友' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '二群叫你' } }],
    });
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 20001,
      message_id: 301, time: nowSec, sender: { nickname: '小雨' },
      message: [{ type: 'text', data: { text: '私聊测试' } }],
    });

    // Search archive in group 10001 works in standard mode
    const searchOut = await world.tools()[3].handler(
      { turn: scene1.wakeId, query: '背景闲聊第2条' },
      { role: 'main', log: nullLogger() },
    );
    expect((searchOut as { text: string }).text).toContain('背景闲聊第2条');

    // Reply to group 10001, then finish turn WITHOUT calling onHandoffEnded()
    const reply1 = await world.tools()[0].handler(
      { turn: scene1.wakeId, text: '一群收到' },
      { role: 'main', log: nullLogger() },
    );
    expect(reply1).toMatchObject({ text: '平台已确认发送' });
    expect(onebot.sent[0]).toMatchObject({ action: 'send_group_msg', params: { group_id: 10001 } });

    // Key non-deadlock assertion: onTurnEnded() immediately releases and dispatches group 10002
    world.onTurnEnded();
    await waitFor(() => events.length === 2);
    const ev2 = events[1];
    expect(ev2.text).toContain('[QQ群·测试二群]');
    const scene2 = ev2.meta?.scene as { wakeId: string };
    world.onEventsSettled([ev2], 'delivered');
    await world.tools()[0].handler({ turn: scene2.wakeId, text: '二群收到' }, { role: 'main', log: nullLogger() });
    expect(onebot.sent[1]).toMatchObject({ action: 'send_group_msg', params: { group_id: 10002 } });

    // Next onTurnEnded() immediately dispatches DM 20001
    world.onTurnEnded();
    await waitFor(() => events.length === 3);
    const ev3 = events[2];
    expect(ev3.text).toContain('[QQ私聊·小雨同学]');
    const scene3 = ev3.meta?.scene as { wakeId: string };
    world.onEventsSettled([ev3], 'delivered');
    await world.tools()[0].handler({ turn: scene3.wakeId, text: '私聊收到' }, { role: 'main', log: nullLogger() });
    expect(onebot.sent[2]).toMatchObject({ action: 'send_private_msg', params: { user_id: 20001 } });
    world.onTurnEnded();

    // Now test INCREMENTAL delivery in group 10001: send 1 normal message + 1 mention quoting pre-cursor #110
    const nextSec = Math.floor(Date.now() / 1000);
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 10001, user_id: 30002,
      message_id: 122, time: nextSec, sender: { card: '阿二' },
      message: [{ type: 'text', data: { text: '增量中间句' } }],
    });
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 10001, user_id: 30001,
      message_id: 123, time: nextSec, sender: { card: '阿一' },
      message: [
        { type: 'reply', data: { id: '110' } },
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: '续聊引用旧句' } },
      ],
    });
    await waitFor(() => events.length === 4);
    const ev4 = events[3];
    const scene4 = ev4.meta?.scene as { wakeId: string; lines: unknown[] };
    // Incremental slice: only the quoted old message (#110) + new msg (#122) + trigger (#123) = 3 lines!
    // Must NOT repeat earlier lines or the bot's own previous reply ('一群收到').
    expect(scene4.lines.length).toBe(3);
    expect(ev4.text).toContain('背景闲聊第10条');
    expect(ev4.text).toContain('增量中间句');
    expect(ev4.text).toContain('续聊引用旧句');
    expect(ev4.text).not.toContain('背景闲聊第18条');
    expect(ev4.text).not.toContain('一群收到');
    world.onEventsSettled([ev4], 'delivered');
    world.onTurnEnded();

    // After host Bot performs a handoff/compaction, incremental cursor resets -> fresh compact background!
    world.onHandoffEnded();
    onebot.push({
      post_type: 'message', message_type: 'group', group_id: 10001, user_id: 30001,
      message_id: 124, time: Math.floor(Date.now() / 1000), sender: { card: '阿一' },
      message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '交接后再问' } }],
    });
    await waitFor(() => events.length === 5);
    const ev5 = events[4];
    const scene5 = ev5.meta?.scene as { lines: unknown[] };
    expect(scene5.lines.length).toBe(15);
    expect(ev5.text).toContain('一群收到');
    expect(ev5.text).toContain('交接后再问');
  });

  it('delivers only unread DM messages and strips bot echoes across 2-bubble splits, clock skew, concurrent arrivals, and >30m pauses', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqmote-std-dm-inc-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode: 'standard',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '',
      listenGroups: [],
      backfill: false,
      dm: { enabled: true, allowUsers: '20001', maxPer10Minutes: 30, backfill: false },
      scene: { maxLines: 80, maxTokens: 4800, maxAgeHours: 12, standardMode: 'incremental', splitBubbles: true },
      limits: { ...ctx.cfg.limits, minIntervalSec: 0, repeatSec: 0, maxGlobalPer5Sec: 30, maxGlobalPerMinute: 60 },
    });

    const { host, events } = statefulHost();
    const world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 50,
      reconnectMaxMs: 120,
      burst: { normalMs: 30, bareMs: 30 },
      bubbleSplitPauseMs: 0,
    });
    cleanups.push(() => world.stop());
    await world.start(host);
    await new Promise(r => setTimeout(r, 60));

    // Turn 1: two quick DMs with QQ server clock 25s behind local PC clock.
    const t1Sec = Math.floor(Date.now() / 1000) - 25;
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 20001,
      message_id: 901, time: t1Sec, sender: { nickname: '会动的毛球' },
      message: [{ type: 'text', data: { text: '二次测试 我再看看你那边是什么情况' } }],
    });
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 20001,
      message_id: 902, time: t1Sec, sender: { nickname: '会动的毛球' },
      message: [{ type: 'text', data: { text: '有可能  现在呢' } }],
    });
    await waitFor(() => events.length === 1);
    const ev1 = events[0];
    const scene1 = ev1.meta?.scene as { wakeId: string; lines: unknown[] };
    expect(scene1.lines.length).toBe(2);
    expect(ev1.text).toContain('二次测试');
    expect(ev1.text).toContain('现在呢');
    expect(ev1.text).not.toContain('本号');
    world.onEventsSettled([ev1], 'delivered');

    // Reply splits into 2 bubbles; simulate OneBot pushing message_sent echoes for both bubbles.
    const r1 = await world.tools()[0].handler(
      {
        turn: scene1.wakeId,
        text: '收到啦！这回干干净净，进来的就只有两条消息。不过刚才可能重启过缓存，你可以再发一条试试看。',
      },
      { role: 'main', log: nullLogger() },
    );
    expect(r1).toMatchObject({ text: '平台已确认发送' });
    expect(onebot.sent.length).toBe(2);
    onebot.push({
      post_type: 'message_sent', message_type: 'private', user_id: 90001, target_id: 20001,
      message_id: 5001, time: Math.floor(Date.now() / 1000),
      message: [{ type: 'text', data: { text: String((onebot.sent[0].params.message as Array<{ data: { text: string } }>)[0].data.text) } }],
    });
    onebot.push({
      post_type: 'message_sent', message_type: 'private', user_id: 90001, target_id: 20001,
      message_id: 5002, time: Math.floor(Date.now() / 1000),
      message: [{ type: 'text', data: { text: String((onebot.sent[1].params.message as Array<{ data: { text: string } }>)[0].data.text) } }],
    });
    world.onTurnEnded();

    // Turn 2: next DM still carries -20s clock skew -> MUST contain ONLY m5, zero replay, zero bot echo.
    const t2Sec = Math.floor(Date.now() / 1000) - 20;
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 20001,
      message_id: 905, time: t2Sec, sender: { nickname: '会动的毛球' },
      message: [{ type: 'text', data: { text: '那你觉得这个是好是坏？' } }],
    });
    await waitFor(() => events.length === 2);
    const ev2 = events[1];
    const scene2 = ev2.meta?.scene as { wakeId: string; lines: unknown[] };
    expect(scene2.lines.length).toBe(1);
    expect(ev2.text).toContain('那你觉得这个是好是坏');
    expect(ev2.text).not.toContain('二次测试');
    expect(ev2.text).not.toContain('现在呢');
    expect(ev2.text).not.toContain('收到啦');
    expect(ev2.text).not.toContain('缓存');
    expect(ev2.text).not.toContain('本号');
    world.onEventsSettled([ev2], 'delivered');

    // Turn 3 (mid-reply concurrent arrival): user sends m6 while Turn 2 reply is being sent.
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 20001,
      message_id: 906, time: Math.floor(Date.now() / 1000) - 18, sender: { nickname: '会动的毛球' },
      message: [{ type: 'text', data: { text: '我顺便补一句并发消息' } }],
    });
    await new Promise(r => setTimeout(r, 60));
    await world.tools()[0].handler(
      {
        turn: scene2.wakeId,
        text: '我觉得只发增量新消息是对的。这样省 token，而且上下文也干净得多。',
      },
      { role: 'main', log: nullLogger() },
    );
    world.onTurnEnded();
    await waitFor(() => events.length === 3);
    const ev3 = events[2];
    const scene3 = ev3.meta?.scene as { wakeId: string; lines: unknown[] };
    expect(scene3.lines.length).toBe(1);
    expect(ev3.text).toContain('并发消息');
    expect(ev3.text).not.toContain('二次测试');
    expect(ev3.text).not.toContain('好是坏');
    expect(ev3.text).not.toContain('省 token');
    expect(ev3.text).not.toContain('本号');
    world.onEventsSettled([ev3], 'delivered');
    world.onTurnEnded();

    // Turn 4 (>30m pause without onHandoffEnded): MUST still deliver only m7 without replaying history.
    const dmLane = (world as unknown as { standardHub: { dms: Map<string, { lastDeliveredAtMs: number }> } }).standardHub.dms.get('20001')!;
    dmLane.lastDeliveredAtMs = Date.now() - 45 * 60_000;
    onebot.push({
      post_type: 'message', message_type: 'private', user_id: 20001,
      message_id: 907, time: Math.floor(Date.now() / 1000) - 10, sender: { nickname: '会动的毛球' },
      message: [{ type: 'text', data: { text: '过了四十五分钟再来敲你' } }],
    });
    await waitFor(() => events.length === 4);
    const ev4 = events[3];
    const scene4 = ev4.meta?.scene as { wakeId: string; lines: unknown[] };
    expect(scene4.lines.length).toBe(1);
    expect(ev4.text).toContain('四十五分钟');
    expect(ev4.text).not.toContain('二次测试');
    expect(ev4.text).not.toContain('并发消息');
    expect(ev4.text).not.toContain('本号');
  });

  it('reports standard-mode sticker vision availability, stores/clears vision key, and keeps zh/en locale keys symmetric', async () => {
    const zh = JSON.parse(readFileSync(new URL('../src/locales/zh.json', import.meta.url), 'utf8')) as Record<string, string>;
    const en = JSON.parse(readFileSync(new URL('../src/locales/en.json', import.meta.url), 'utf8')) as Record<string, string>;
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());

    const dir = mkdtempSync(join(tmpdir(), 'qqmote-std-vision-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const onebot = await startMockOneBot(90001);
    cleanups.push(() => onebot.close());

    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode: 'standard',
      enabled: true,
      wsUrl: onebot.url,
      expectedSelfId: '90001',
      groupIds: '10001',
      listenGroups: ['10001'],
      backfill: false,
    });

    const { host } = statefulHost();
    const world = new QQMoteWorld(ctx, undefined, { reconnectBaseMs: 50, reconnectMaxMs: 120 });
    cleanups.push(() => world.stop());
    await world.start(host);

    const ui = world.webUi('zh');
    const before = await ui.invoke!('stickers', 'list', [{}]) as {
      mode: string;
      activeVisionSupported: boolean;
      autoTagAvailable: boolean;
      hasVisionKey: boolean;
    };
    expect(before.mode).toBe('standard');
    expect(before.activeVisionSupported).toBe(false);
    expect(before.autoTagAvailable).toBe(false);
    expect(before.hasVisionKey).toBe(false);

    const saved = await ui.invoke!('stickers', 'saveVisionKey', [{ key: 'sk-test-vision-key' }]) as {
      ok: boolean;
      hasVisionKey: boolean;
    };
    expect(saved).toMatchObject({ ok: true, hasVisionKey: true });

    ctx.cfg.stickers = {
      ...ctx.cfg.stickers,
      autoTag: {
        provider: 'auto',
        apiBaseUrl: 'https://api.example.com/v1',
        model: 'vision-mini',
        batchSize: 4,
      },
    };
    const after = await ui.invoke!('stickers', 'list', [{}]) as {
      mode: string;
      activeVisionSupported: boolean;
      autoTagAvailable: boolean;
      hasVisionKey: boolean;
    };
    expect(after.mode).toBe('standard');
    expect(after.activeVisionSupported).toBe(false);
    expect(after.autoTagAvailable).toBe(true);
    expect(after.hasVisionKey).toBe(true);

    const cleared = await ui.invoke!('stickers', 'saveVisionKey', [{ clear: true }]) as {
      ok: boolean;
      hasVisionKey: boolean;
    };
    expect(cleared).toMatchObject({ ok: true, hasVisionKey: false });
  });
});
