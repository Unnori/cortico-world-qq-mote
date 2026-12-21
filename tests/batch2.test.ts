import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { BurstCoalescer, isBareWake } from '../src/burst.ts';
import { expandForwardWithLoader, MAX_FORWARD_NODES } from '../src/driver.ts';
import definition from '../src/index.ts';
import { normalize } from '../src/normalize.ts';
import { TurnQueue } from '../src/queue.ts';
import { applyReplyBudget, normalizeReplyText, replyBudgetFor, replyTool, trimAtSentenceBoundary } from '../src/tools.ts';
import { QQMoteWorld } from '../src/world.ts';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
  vi.useRealTimers();
});

describe('Batch 2: forward expansion, burst coalescing, and reply length budgets', () => {
  it('expands multi-shape OneBot forwards with nesting cap, cycle guard, redaction, and intact=false safety', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const line = normalize({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 10, time: nowSec,
      sender: { card: '甲' },
      message: [
        { type: 'at', data: { qq: '90001' } },
        { type: 'text', data: { text: '帮我看下这个' } },
        { type: 'forward', data: { id: 'fwd_root' } },
      ],
    }, '1001', '90001', '猫猫')!;
    expect(line.intact).toBe(false);
    expect(line.forwards).toEqual([{ part: 2, id: 'fwd_root' }]);

    const store: Record<string, unknown> = {
      fwd_root: {
        messages: [
          {
            type: 'node',
            data: {
              sender: { card: '阿明' },
              content: [{ type: 'text', data: { text: 'Bearer secret123 [CQ:at,qq=1] 今晚八点开黑' } }],
            },
          },
          {
            sender: { nickname: '小雨' },
            message: [{ type: 'forward', data: { id: 'fwd_child' } }],
          },
        ],
      },
      // Child references back to fwd_root (cycle!) plus a deep level 2 child
      fwd_child: {
        message: [
          { nickname: '老王', content: '收到啦' },
          { nickname: '环测试', content: [{ type: 'forward', data: { id: 'fwd_root' } }] },
        ],
      },
      // Direct array shape with 20 nodes -> capped at MAX_FORWARD_NODES
      fwd_many: Array.from({ length: MAX_FORWARD_NODES + 8 }, (_, i) => ({
        nickname: `U${i + 1}`,
        content: `消息内容${i + 1}`,
      })),
    };

    const expanded = await expandForwardWithLoader('fwd_root', async id => store[id], 520);
    expect(expanded).toBeDefined();
    expect(expanded).toContain('[转发(2条):');
    expect(expanded).toContain('阿明: [凭证] [文本段] 今晚八点开黑');
    expect(expanded).toContain('[嵌套转发(2条): 老王: 收到啦 | 环测试: [嵌套转发]]');
    expect(expanded).not.toContain('secret123');
    expect(expanded).not.toContain('[CQ:');

    const capped = await expandForwardWithLoader('fwd_many', async id => store[id], 180);
    expect(capped).toBeDefined();
    expect(Array.from(capped!).length).toBeLessThanOrEqual(185);
    expect(capped).toContain('…');
  });

  it('coalesces bare calls with follow-up sentences, respects maxMs hard cap, and queues distinct senders without dropping', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const bareAt = normalize({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 1, time: nowSec,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }],
    }, '1001', '90001', '猫猫')!;
    const bareName = normalize({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 2, time: nowSec,
      sender: { card: '甲' }, message: [{ type: 'text', data: { text: '猫猫在吗？' } }],
    }, '1001', '90001', '猫猫')!;
    const realQuestion = normalize({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 3, time: nowSec,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '帮我查下报错' } }],
    }, '1001', '90001', '猫猫')!;

    expect(isBareWake(bareAt, '猫猫', false)).toBe(true);
    expect(isBareWake(bareName, '猫猫', false)).toBe(true);
    expect(isBareWake(realQuestion, '猫猫', false)).toBe(false);

    vi.useFakeTimers();
    const t0 = Date.parse('2026-12-15T12:00:00Z');
    vi.setSystemTime(t0);
    const flushed: Array<{ sender: string; msg: string }> = [];
    const coalescer = new BurstCoalescer<{ sender: string; msg: string }>({ normalMs: 800, bareMs: 2_600, maxMs: 5_000 });

    // Bare wake starts 2.6s wait
    coalescer.schedule('u1', { sender: 'u1', msg: '@猫猫' }, { bare: true, now: t0 }, p => flushed.push(p));
    vi.advanceTimersByTime(1_500);
    expect(flushed).toHaveLength(0);

    // Same sender sends non-@ follow-up at +1.5s -> absorbed & flushed in 800ms
    expect(coalescer.followUp('u1', t0 + 1_500, prev => ({ ...prev, msg: '真实问题' }))).toBe(true);
    expect(coalescer.followUp('u2', t0 + 1_500, prev => prev)).toBe(false);
    vi.advanceTimersByTime(799);
    expect(flushed).toHaveLength(0);
    vi.advanceTimersByTime(2);
    expect(flushed).toEqual([{ sender: 'u1', msg: '真实问题' }]);

    // Hard cap: continuous follow-ups cannot starve beyond maxMs (5s)
    flushed.length = 0;
    const t1 = Date.now();
    coalescer.schedule('u1', { sender: 'u1', msg: 's0' }, { bare: false, now: t1 }, p => flushed.push(p));
    for (let i = 1; i <= 8; i++) {
      vi.advanceTimersByTime(700);
      coalescer.followUp('u1', Date.now(), prev => ({ ...prev, msg: `s${i}` }));
    }
    expect(flushed).toHaveLength(1);

    // Different sender immediately flushes prior burst without dropping either sender
    flushed.length = 0;
    const t2 = Date.now();
    coalescer.schedule('u1', { sender: 'u1', msg: 'A' }, { bare: false, now: t2 }, p => flushed.push(p));
    coalescer.schedule('u2', { sender: 'u2', msg: 'B' }, { bare: false, now: t2 + 100 }, p => flushed.push(p));
    expect(flushed).toEqual([{ sender: 'u1', msg: 'A' }]);
    vi.advanceTimersByTime(800);
    expect(flushed).toEqual([{ sender: 'u1', msg: 'A' }, { sender: 'u2', msg: 'B' }]);
    vi.useRealTimers();

    // TurnQueue accepts up to 2 distinct senders in the same scope sequentially without dropping B
    const ran: string[] = [];
    const queue = new TurnQueue(() => {}, () => {}, 1);
    let releaseA!: () => void;
    expect(queue.add({
      scope: 'g1', sender: 'uA', receivedAtMs: Date.now(), supplement: () => {},
      run: () => new Promise<void>(r => { ran.push('uA'); releaseA = r; }),
    })).toBe(true);
    expect(queue.add({
      scope: 'g1', sender: 'uB', receivedAtMs: Date.now(), supplement: () => {},
      run: async () => { ran.push('uB'); },
    })).toBe(true);
    expect(queue.add({
      scope: 'g1', sender: 'uC', receivedAtMs: Date.now(), supplement: () => {},
      run: async () => { ran.push('uC'); },
    })).toBe(true);
    // 3rd distinct waiting sender exceeds MAX_PENDING_PER_SCOPE=2 -> rejected cleanly
    expect(queue.add({
      scope: 'g1', sender: 'uD', receivedAtMs: Date.now(), supplement: () => {},
      run: async () => { ran.push('uD'); },
    })).toBe(false);
    await new Promise(r => setTimeout(r, 15));
    releaseA();
    await new Promise(r => setTimeout(r, 30));
    expect(ran).toEqual(['uA', 'uB', 'uC']);
    await queue.stop();
  });

  it('preserves controlled multiline replies and enforces per-mode reply length budgets', async () => {
    // Multiline formatting preserved up to 8 lines; credentials/control chars still rejected
    const delivered: string[] = [];
    const tool = replyTool(async (_turn, text) => { delivered.push(text); return { text: 'ok' }; });
    const ctx = { role: 'group', log: nullLogger() };

    const multi = await tool.handler({ turn: 't1', text: '结论如下：\n1. 先看日志\n2. 再重启服务\n\n\n搞定' }, ctx);
    expect(multi).toEqual({ text: 'ok' });
    expect(delivered[0]).toBe('结论如下：\n1. 先看日志\n2. 再重启服务\n\n搞定');

    expect(normalizeReplyText('a\nb\nc\nd\ne\nf', 3)).toBe('a\nb\nc d e f');
    expect(trimAtSentenceBoundary('第一句很自然。第二句也很好！第三句其实非常长会超出预算上限。', 20))
      .toBe('第一句很自然。第二句也很好！');

    // Ambient budget: preserves replies <=220 chars without mid-sentence chopping, rejects >220 runaway essays
    const ambBudget = replyBudgetFor('', 'ambient');
    const longAmb = '哈哈确实如此！'.repeat(18); // 126 chars
    const keptAmb = applyReplyBudget(longAmb, ambBudget);
    expect(keptAmb).toEqual({ ok: true, text: longAmb, trimmed: false });
    const runawayAmb = '长篇大论。'.repeat(50); // 250 chars
    expect(applyReplyBudget(runawayAmb, ambBudget)).toMatchObject({ ok: false });

    // Group & DM turns both receive full 500-char / 8-line schema budget without keyword-based chopping
    const casualBudget = replyBudgetFor('晚上好呀', 'group');
    expect(casualBudget.maxChars).toBe(500);
    const detailBudget = replyBudgetFor('帮我解释一下这段报错原因', 'group');
    expect(detailBudget.maxChars).toBe(500);
    const dmBudget = replyBudgetFor('晚上好', 'dm');
    expect(dmBudget.maxChars).toBe(500);

    const casualText = '今天天气真不错，适合出去散散步。'.repeat(18); // 288 chars
    expect(applyReplyBudget(casualText, casualBudget)).toEqual({ ok: true, text: casualText, trimmed: false });
    expect(applyReplyBudget(casualText, detailBudget)).toEqual({ ok: true, text: casualText, trimmed: false });
  });

  it('end-to-end merges bare @ + follow-up forward message, expands get_forward_msg, and applies casual reply budget', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>(r => wss.once('listening', r));
    const port = (wss.address() as { port: number }).port;
    const sockets = new Set<WebSocket>();
    const sent: Array<{ action: string; params: Record<string, unknown> }> = [];
    let forwardCalls = 0;
    let seq = 500;
    wss.on('connection', ws => {
      sockets.add(ws);
      ws.on('close', () => sockets.delete(ws));
      ws.on('message', raw => {
        const frame = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
        if (frame.action === 'get_login_info') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 90001 }, echo: frame.echo }));
        } else if (frame.action === 'get_group_list') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ group_id: 1001, group_name: '测试群' }], echo: frame.echo }));
        } else if (frame.action === 'get_forward_msg') {
          forwardCalls++;
          ws.send(JSON.stringify({
            status: 'ok', retcode: 0, echo: frame.echo,
            data: {
              messages: [
                { sender: { card: '阿明' }, message: [{ type: 'text', data: { text: '今晚八点一起打游戏' } }] },
                { sender: { card: '小雨' }, message: [{ type: 'text', data: { text: '好耶准时到' } }] },
              ],
            },
          }));
        } else if (frame.action === 'send_group_msg') {
          sent.push({ action: frame.action, params: frame.params });
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
        }
      });
    });
    cleanups.push(() => new Promise<void>(r => {
      for (const ws of sockets) ws.terminate();
      wss.close(() => r());
    }));

    const dir = mkdtempSync(join(tmpdir(), 'qqmote-batch2-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true, wsUrl: `ws://127.0.0.1:${port}`, expectedSelfId: '90001',
      groupIds: '1001', wakeWords: '猫猫', backfill: false,
    });

    const events: EventEnvelope[] = [];
    let cursor = 0;
    let cogCalls = 0;
    let capturedScene = '';
    let capturedReceipt = '';
    let world!: QQMoteWorld;

    const host: WorldHost = {
      store: {
        latestCursor: () => cursor,
        get: (c: number) => events.find(e => e.cursor === c),
        range: () => [],
      } as unknown as WorldHost['store'],
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const { blobs: _b, ...rest } = input;
        const ev: EventEnvelope = {
          ...rest, origin: input.origin ?? 'external', run: 'run-b2', cursor: ++cursor,
          contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
        };
        events.push(ev);
        return ev;
      },
      pushDeferred: async () => ({}),
      blob: { put: async () => ({ handle: 'b1', mime: 'image/jpeg', bytes: 0, fallbackText: '' }), get: async () => null },
      reportUsage: () => {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true } as unknown as WorldHost['modelFacts'],
      log: nullLogger(),
      cognition: {
        request: async (req: Parameters<NonNullable<WorldHost['cognition']>['request']>[0]) => {
          const cmd = JSON.parse(req.brief) as { op: string; turn?: string; cursor?: number };
          if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2 }) };
          if (cmd.op === 'turn' && cmd.turn && cmd.cursor) {
            cogCalls++;
            const ev = events.find(e => e.cursor === cmd.cursor)!;
            capturedScene = ev.text;
            // Reply with a 280-char rambling essay on a casual trigger -> trimmed cleanly within 220 chars
            const longReply = '看到聊天记录啦，今晚八点准时开黑。'.repeat(16);
            const res = await world.tools()[0].handler({ turn: cmd.turn, text: longReply }, { role: 'group', log: nullLogger() });
            capturedReceipt = typeof res === 'string' ? res : res.text;
            return { text: JSON.stringify({ v: 2, ok: true, calls: 1, input: 40, output: 20, providerMs: 10, receipts: [] }) };
          }
          return { error: 'bad' };
        },
      },
    } as unknown as WorldHost;

    world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 50, reconnectMaxMs: 120,
      burst: { normalMs: 40, bareMs: 180, maxMs: 400 },
    });
    cleanups.push(() => world.stop());
    await world.start(host);

    const ts = Math.floor(Date.now() / 1000);
    const push = (frame: Record<string, unknown>) => {
      for (const ws of sockets) ws.send(JSON.stringify(frame));
    };

    // 1. User sends bare "@猫猫"
    push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 901, time: ts,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }],
    });
    // 2. 40ms later, same user sends the actual forward card WITHOUT @ -> merges into single turn!
    await new Promise(r => setTimeout(r, 40));
    push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 902, time: ts,
      sender: { card: '甲' },
      message: [{ type: 'text', data: { text: '看看这段' } }, { type: 'forward', data: { id: 'fwd_e2e' } }],
    });

    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline && sent.length === 0) await new Promise(r => setTimeout(r, 20));

    expect(cogCalls).toBe(1);
    expect(forwardCalls).toBe(1);
    expect(capturedScene).toContain('"@你"');
    expect(capturedScene).toContain('[转发(2条): 阿明: 今晚八点一起打游戏 | 小雨: 好耶准时到]');
    expect(capturedReceipt).not.toContain('已按长度预算精简');
    expect(sent).toHaveLength(1);
    const sentText = (sent[0].params.message as Array<{ type: string; data: { text?: string } }>)
      .find(s => s.type === 'text')?.data.text ?? '';
    expect(sentText).toBe('看到聊天记录啦，今晚八点准时开黑。'.repeat(16));
  });

  it('detects frozen zombie OneBot sockets via silent heartbeat probe and preserves buffer + sent across brief reconnects', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>(r => wss.once('listening', r));
    const port = (wss.address() as { port: number }).port;
    const sockets = new Set<WebSocket>();
    let frozen = false;
    let loginProbes = 0;
    let connections = 0;
    let seq = 800;

    wss.on('connection', ws => {
      connections++;
      sockets.add(ws);
      ws.on('close', () => sockets.delete(ws));
      ws.on('message', raw => {
        const frame = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
        if (frame.action === 'get_login_info') {
          loginProbes++;
          if (frozen) return; // Simulate half-open frozen socket (no reply, TCP stays open)
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 90001 }, echo: frame.echo }));
        } else if (frame.action === 'get_group_list') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ group_id: 1001, group_name: '保活测试群' }], echo: frame.echo }));
        } else if (frame.action === 'send_group_msg') {
          ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: frame.echo }));
        }
      });
    });
    cleanups.push(() => new Promise<void>(r => {
      for (const ws of sockets) ws.terminate();
      wss.close(() => r());
    }));

    const dir = mkdtempSync(join(tmpdir(), 'qqmote-hb-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const ctx = fakeWorldContext(definition, { scratchDir: dir });
    Object.assign(ctx.cfg, {
      chatMode:'legacy',
      enabled: true, wsUrl: `ws://127.0.0.1:${port}`, expectedSelfId: '90001',
      groupIds: '1001', wakeWords: '猫猫', wakeOnReply: true, backfill: false,
      limits: { ...ctx.cfg.limits, minIntervalSec: 0 },
    });

    const events: EventEnvelope[] = [];
    let cursor = 0;
    let cogCalls = 0;
    const scenes: string[] = [];
    let world!: QQMoteWorld;

    const host: WorldHost = {
      store: {
        latestCursor: () => cursor,
        get: (c: number) => events.find(e => e.cursor === c),
        range: () => [],
      } as unknown as WorldHost['store'],
      pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0], opts?: Parameters<WorldHost['pushEvent']>[1]) => {
        const { blobs: _b, ...rest } = input;
        const ev: EventEnvelope = {
          ...rest, origin: input.origin ?? 'external', run: 'run-hb', cursor: ++cursor,
          contextDelivery: opts?.deliver === false ? 'archive-only' : 'deliver',
        };
        events.push(ev);
        return ev;
      },
      pushDeferred: async () => ({}),
      blob: { put: async () => ({ handle: 'b1', mime: 'image/jpeg', bytes: 0, fallbackText: '' }), get: async () => null },
      reportUsage: () => {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true } as unknown as WorldHost['modelFacts'],
      log: nullLogger(),
      cognition: {
        request: async (req: Parameters<NonNullable<WorldHost['cognition']>['request']>[0]) => {
          const cmd = JSON.parse(req.brief) as { op: string; turn?: string; cursor?: number };
          if (cmd.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 2 }) };
          if (cmd.op === 'turn' && cmd.turn && cmd.cursor) {
            cogCalls++;
            const ev = events.find(e => e.cursor === cmd.cursor)!;
            scenes.push(ev.text);
            await world.tools()[0].handler({ turn: cmd.turn, text: `回执${cogCalls}` }, { role: 'group', log: nullLogger() });
            return { text: JSON.stringify({ v: 2, ok: true, calls: 1, input: 30, output: 10, providerMs: 8, receipts: [] }) };
          }
          return { error: 'bad' };
        },
      },
    } as unknown as WorldHost;

    world = new QQMoteWorld(ctx, undefined, {
      reconnectBaseMs: 40, reconnectMaxMs: 100,
      burst: { normalMs: 25, bareMs: 60, maxMs: 120 },
      heartbeat: { heartbeatIntervalMs: 80, heartbeatTimeoutMs: 70 },
    });
    cleanups.push(() => world.stop());
    await world.start(host);

    const waitUntil = async (fn: () => boolean, ms = 3_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (fn()) return;
        await new Promise(r => setTimeout(r, 15));
      }
      throw new Error('waitUntil timed out');
    };
    const push = (frame: Record<string, unknown>) => {
      for (const ws of sockets) ws.send(JSON.stringify(frame));
    };

    const ts = Math.floor(Date.now() / 1000);
    // 1. Seed background context + first wake -> Bot replies with message_id = 801
    push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5002, message_id: 1001, time: ts - 2,
      sender: { card: '乙' }, message: [{ type: 'text', data: { text: '断线前聊到的关键上文' } }],
    });
    push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 1002, time: ts,
      sender: { card: '甲' }, message: [{ type: 'at', data: { qq: '90001' } }, { type: 'text', data: { text: '第一轮测试' } }],
    });
    await waitUntil(() => cogCalls === 1);

    // 2. Freeze server silently -> heartbeat watchdog detects zombie socket and drops to error state
    frozen = true;
    await waitUntil(() => world.webUi().lamps?.[0].state === 'error');
    expect(loginProbes).toBeGreaterThanOrEqual(2);

    // 3. Unfreeze server -> auto-reconnects seamlessly with preserved buffer & sent table
    frozen = false;
    await waitUntil(() => world.webUi().lamps?.[0].state === 'online' && connections >= 2);

    // 4. Quote Bot's pre-disconnect reply (message_id=801) WITHOUT @ or wakeWord -> wakeOnReply still wakes AND retains context!
    push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 5001, message_id: 1003, time: Math.floor(Date.now() / 1000),
      sender: { card: '甲' },
      message: [{ type: 'reply', data: { id: '801' } }, { type: 'text', data: { text: '顺着刚才继续说' } }],
    });
    await waitUntil(() => cogCalls === 2);
    expect(scenes[1]).toContain('断线前聊到的关键上文');
    expect(scenes[1]).toContain('回执1');
    expect(scenes[1]).toContain('原因=reply');
  });
});
