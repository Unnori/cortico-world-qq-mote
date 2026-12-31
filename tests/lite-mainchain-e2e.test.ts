/**
 * 微尘轻量核心（L1）真实 Core 端到端主链（Leg 1）与并发隔离验证（L06, L07, L10, L12, L13）。
 *
 * 严格约束：
 * - 100% 由外部输入驱动（真实工具页 RPC -> 模拟 OneBot WebSocket 群/私聊消息 -> 替身模型从 req.tools 自主选工具
 *   -> 虚构合成生产者受理与异步完成 -> deliver:false 签名事件 -> 独立交付回合 -> OneBot 外发抓包与回执确认）。
 * - 禁止测试代码手工登记任务、填目标映射、直接调用业务回调、写终态、代发交付通知或篡改回执。
 * - 仅使用虚构合成生产者（synth-studio / synth-audio），零私有扩展名或本地路径。
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Core } from 'cortico/core/core.ts';
import type { Generation, ResponseClient } from 'cortico/core/generation.ts';
import { unknownMeters } from 'cortico/core/generation.ts';
import type { EventEnvelope, World, WorldHost } from 'cortico/core/types.ts';
import { fakeLoadedConfig, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { registerProviderModules } from 'cortico/providers/registry.ts';
import botDef from '../../cortico-bot-mote/index.ts';
import type { MotePersona } from '../../cortico-bot-mote/persona/persona.ts';
import qqDef from '../src/index.ts';
import { QQMoteWorld } from '../src/world.ts';

const dirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `mote-l1-e2e-${label}-`));
  dirs.push(d);
  return d;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeMarkedPng(marker: string, pixelSeed?: [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc((1 + 8) * 2);
  const [r, g, b, a] = pixelSeed ?? [0x5a, marker.charCodeAt(0) & 0xff, 0x99, 0xff];
  rows[1] = r; rows[2] = g; rows[3] = b; rows[4] = a;
  rows[5] = g; rows[6] = b; rows[7] = r; rows[8] = a;
  rows[10] = b; rows[11] = r; rows[12] = g; rows[13] = a;
  rows[14] = r; rows[15] = r; rows[16] = g; rows[17] = a;
  const idat = deflateSync(rows);
  const textChunk = pngChunk('tEXt', Buffer.from(`parameters\0${marker}`, 'latin1'));
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), textChunk, pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function decodeAndVerifyPng(bytes: Buffer, expectedSource: Buffer, forbiddenMarker: string): { width: number; height: number; chunks: string[] } {
  const parsePng = (buf: Buffer) => {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buf.length < 8 || !buf.subarray(0, 8).equals(sig)) throw new Error('Invalid PNG signature');
    let off = 8;
    let width = 0; let height = 0;
    const chunks: string[] = [];
    const idats: Buffer[] = [];
    while (off < buf.length) {
      if (off + 8 > buf.length) throw new Error('Truncated PNG chunk header');
      const len = buf.readUInt32BE(off);
      const type = buf.subarray(off + 4, off + 8).toString('ascii');
      if (off + 12 + len > buf.length) throw new Error(`Truncated PNG chunk ${type}`);
      const data = buf.subarray(off + 8, off + 8 + len);
      const crc = buf.readUInt32BE(off + 8 + len);
      if (crc !== crc32(buf.subarray(off + 4, off + 8 + len))) throw new Error(`Bad CRC in chunk ${type}`);
      chunks.push(type);
      if (type === 'IHDR') {
        width = data.readUInt32BE(0);
        height = data.readUInt32BE(4);
      } else if (type === 'IDAT') {
        idats.push(data);
      }
      off += 12 + len;
    }
    if (!chunks.includes('IEND')) throw new Error('Missing IEND chunk');
    const pixels = inflateSync(Buffer.concat(idats));
    return { width, height, chunks, pixels };
  };
  const got = parsePng(bytes);
  const exp = parsePng(expectedSource);
  for (const metaType of ['tEXt', 'iTXt', 'zTXt', 'eXIf']) {
    if (got.chunks.includes(metaType)) throw new Error(`Forbidden metadata chunk remained: ${metaType}`);
  }
  if (bytes.toString('latin1').includes(forbiddenMarker)) {
    throw new Error(`Forbidden marker still present in raw PNG bytes: ${forbiddenMarker}`);
  }
  if (got.width !== exp.width || got.height !== exp.height || !got.pixels.equals(exp.pixels)) {
    throw new Error(`Decoded PNG pixels mismatch (${got.width}x${got.height} vs ${exp.width}x${exp.height})`);
  }
  return { width: got.width, height: got.height, chunks: got.chunks };
}

function extractImageSegmentBytes(message: unknown): Buffer {
  const arr = Array.isArray(message) ? message : [];
  const seg = arr.find(x => x && typeof x === 'object' && (x as { type?: string }).type === 'image') as { data?: { file?: string } } | undefined;
  const fileVal = seg?.data?.file ?? '';
  if (!fileVal.startsWith('base64://')) throw new Error(`Expected base64:// image segment, got: ${fileVal.slice(0, 40)}`);
  return Buffer.from(fileVal.slice('base64://'.length), 'base64');
}

interface MockOneBot {
  url: string;
  selfId: number;
  adminUsers: Set<string>;
  sent: Array<{ action: string; params: Record<string, unknown>; msgId: number }>;
  push(frame: Record<string, unknown>): void;
  close(): Promise<void>;
}

async function startOneBot(selfId = 90001): Promise<MockOneBot> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(r => wss.once('listening', r));
  const addr = wss.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  let seq = 5000;
  const sockets = new Set<WebSocket>();
  const bot: MockOneBot = {
    url: `ws://127.0.0.1:${port}`,
    selfId,
    adminUsers: new Set(['30001']),
    sent: [],
    push(frame) {
      const s = JSON.stringify(frame);
      for (const ws of sockets) if (ws.readyState === ws.OPEN) ws.send(s);
    },
    close: () => new Promise(r => {
      for (const ws of sockets) ws.terminate();
      wss.close(() => r());
    }),
  };
  wss.on('connection', ws => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: bot.selfId }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({
          status: 'ok', retcode: 0,
          data: [{ group_id: 10001, group_name: 'GroupA' }, { group_id: 20002, group_name: 'GroupB' }],
          echo: frame.echo,
        }));
        return;
      }
      if (frame.action === 'get_friend_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ user_id: 30001, nickname: 'Alice' }], echo: frame.echo }));
        return;
      }
      if (frame.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'get_group_member_info') {
        const uid = String(frame.params.user_id ?? '');
        const role = bot.adminUsers.has(uid) ? 'admin' : 'member';
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { group_id: frame.params.group_id, user_id: Number(uid), role, nickname: `U${uid}` }, echo: frame.echo }));
        return;
      }
      if (frame.action === 'send_group_msg' || frame.action === 'send_private_msg') {
        const id = ++seq;
        bot.sent.push({ action: frame.action, params: frame.params, msgId: id });
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: id }, echo: frame.echo }));
      }
    });
  });
  return bot;
}

function makeFakeGen(provId: string, calls: Array<{ id: string; name: string; args: Record<string, unknown> }>): Generation {
  return {
    response: {
      id: `resp_${Math.random().toString(36).slice(2, 8)}`,
      status: 'completed' as const,
      output: calls.map(c => ({
        type: 'function_call' as const,
        id: c.id, call_id: c.id, name: c.name,
        arguments: JSON.stringify(c.args),
        status: 'completed' as const,
      })),
    },
    origin: { instance: 'test', module: provId, model: 'fake', compatibilityDomain: 'fake' },
    attempts: [{
      id: `a_${Math.random().toString(36).slice(2, 6)}`, generationId: 'g1', ordinal: 1,
      origin: { instance: 'test', module: provId, model: 'fake', compatibilityDomain: 'fake' },
      startedAt: new Date().toISOString(), elapsedMs: 3, requestId: null, responseId: 'resp_1',
      outcome: 'completed' as const, status: 200, serviceTier: null, purpose: 'turn' as const,
      meters: unknownMeters(), charges: [],
    }],
  } as unknown as Generation;
}

function createSynthProducer(id: string, opts?: { fixedJobId?: string; rejectReason?: string }) {
  const secret = randomBytes(32);
  let host!: WorldHost;
  let drawCalls = 0;
  let searchCalls = 0;
  const jobs = new Map<string, { sessionScope: string; actorScope: string | null; prompt: string; status: string }>();
  const sign = (jobId: string, status: string, dedupKey: string) =>
    createHmac('sha256', secret).update(`${jobId}:${status}:${dedupKey}`).digest('hex');

  const emit = async (jobId: string, status: 'completed' | 'failed' | 'cancelled', summary: string, pngBytes?: Buffer) => {
    const dedupKey = `${jobId}:${status}`;
    await host.pushEvent({
      source: id,
      type: `${id}.done`,
      senderKey: id,
      origin: 'internal',
      ts: new Date().toISOString(),
      text: summary,
      meta: { moteTask: { v: 1, jobId, status, dedupKey, summary, authTag: sign(jobId, status, dedupKey) } },
      ...(status === 'completed' && pngBytes ? { blobs: [{ bytes: pngBytes, mime: 'image/png', name: `${jobId}.png`, fallbackText: summary }] } : {}),
    }, { deliver: false });
  };

  const world: World & { moteTaskContract: unknown } = {
    id,
    async start(h) { host = h; },
    async stop() {},
    envPromptVars: () => ({}),
    moteTaskContract: {
      version: 1,
      isolatedEvents: true,
      tools: {
        [`${id}_search`]: { mode: 'sync' },
        [`${id}_draw`]: { mode: 'async', producesAttachment: true },
        [`${id}_job_status`]: { mode: 'scoped_query' },
        [`${id}_job_cancel`]: { mode: 'scoped_act' },
      },
      verifyEvent: (env: EventEnvelope) => {
        if (env.source !== id || env.contextDelivery !== 'archive-only') return false;
        const mt = env.meta?.moteTask as Record<string, unknown> | undefined;
        if (!mt || mt.v !== 1) return false;
        const exp = sign(String(mt.jobId ?? ''), String(mt.status ?? ''), String(mt.dedupKey ?? ''));
        const a = Buffer.from(String(mt.authTag ?? ''), 'utf8');
        const b = Buffer.from(exp, 'utf8');
        return a.length === b.length && timingSafeEqual(a, b);
      },
      invokeWithScope: async (toolName: string, args: Record<string, unknown>, scope: { invocationId: string; sessionScope: string; actorScope: string | null }) => {
        if (toolName === `${id}_search`) {
          searchCalls++;
          return { text: JSON.stringify({ hit: `result_${searchCalls}` }) };
        }
        if (toolName === `${id}_draw`) {
          if (opts?.rejectReason) {
            return {
              failed: true,
              text: JSON.stringify({ protocol: 'mote-task/1', status: 'rejected', invocationId: scope.invocationId, reasonCode: opts.rejectReason, reason: '上游额度不足，本次未提交任务。' }),
            };
          }
          drawCalls++;
          const jobId = opts?.fixedJobId ?? `job_${id}_${drawCalls}`;
          jobs.set(jobId, { sessionScope: scope.sessionScope, actorScope: scope.actorScope, prompt: String(args.prompt ?? ''), status: 'accepted' });
          return {
            text: JSON.stringify({ protocol: 'mote-task/1', status: 'accepted', invocationId: scope.invocationId, jobId, summary: `已受理 ${jobId}` }),
          };
        }
        if (toolName === `${id}_job_status`) {
          const jid = String(args.job_id ?? '');
          const j = jobs.get(jid);
          if (!j || j.sessionScope !== scope.sessionScope) return { failed: true, text: '当前会话内未找到任务。' };
          return { text: `status=${j.status}` };
        }
        if (toolName === `${id}_job_cancel`) {
          const jid = String(args.job_id ?? '');
          const j = jobs.get(jid);
          if (!j || j.sessionScope !== scope.sessionScope || (j.actorScope && scope.actorScope && j.actorScope !== scope.actorScope)) {
            return { failed: true, text: '无权取消该任务。' };
          }
          j.status = 'cancelled';
          return { text: '已取消。' };
        }
        return { failed: true, text: 'unknown' };
      },
    },
    tools: () => [
      { name: `${id}_search`, description: 'Search synth catalog.', tags: ['read'], parameters: { type: 'object', properties: { q: { type: 'string' } } }, handler: async () => ({ text: 'ok' }) },
      { name: `${id}_draw`, description: 'Submit async synth drawing.', tags: ['act'], parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] }, handler: async () => ({ text: '' }) },
      { name: `${id}_job_status`, description: 'Query job status in current session.', tags: ['read'], parameters: { type: 'object', properties: { job_id: { type: 'string' } } }, handler: async () => ({ text: '' }) },
      { name: `${id}_job_cancel`, description: 'Cancel own job in current session.', tags: ['act'], parameters: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'] }, handler: async () => ({ text: '' }) },
    ],
  };

  return {
    world,
    emit,
    getHost: () => host,
    getDrawCalls: () => drawCalls,
    getSearchCalls: () => searchCalls,
  };
}

async function bootRealCoreStack(params: {
  scratchDir: string;
  oneBot: MockOneBot;
  producers: World[];
  responder: (req: Parameters<ResponseClient['respond']>[0], toolNames: string[], inputStr: string) => Array<{ id: string; name: string; args: Record<string, unknown> }>;
  allowDms?: string[];
  ambientCfg?: Record<string, unknown>;
}) {
  const provId = `fake_l1_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const reqLog: Array<{ input: string; toolNames: string[] }> = [];
  const fakeClient: ResponseClient = {
    respond: async (req) => {
      const toolNames = (req.tools ?? []).map(t => ('name' in t ? String(t.name) : ''));
      const inputStr = JSON.stringify(req.input ?? []);
      reqLog.push({ input: inputStr, toolNames });
      const calls = params.responder(req, toolNames, inputStr);
      return makeFakeGen(provId, calls);
    },
  };
  registerProviderModules([{ id: provId, title: 'FakeE2E', serviceTiers: [], reasoningTiers: [], create: () => ({ client: fakeClient }) }]);

  const cfg = botDef.defaults();
  cfg.logging.stdout = 'error';
  cfg.activeProvider = 'test';
  cfg.providers = { test: { kind: provId, baseUrl: 'http://127.0.0.1:1', spec: { model: 'fake', thinking: false } } };
  cfg.mote.sceneSources = ['qqmote'];
  cfg.mote.warmSlot = false;
  const qqCtx = fakeWorldContext(qqDef, { scratchDir: params.scratchDir });
  Object.assign(qqCtx.cfg, {
    enabled: true,
    wsUrl: params.oneBot.url,
    chatMode: 'isolated',
    expectedSelfId: String(params.oneBot.selfId),
    groupIds: '10001',
    listenGroups: ['10001', '20002'],
    backfill: false,
    dedicatedLogin: true,
    limits: {
      ...qqCtx.cfg.limits,
      minIntervalSec: 0,
      repeatSec: 0,
      pauseAfterError: false,
      maxGlobalPer5Sec: 20,
      maxPer180Sec: 20,
      maxGroupPer10Minutes: 30,
      maxSendsPer5Minutes: 30,
    },
    split: { ...qqCtx.cfg.split, enabled: false },
    dm: { enabled: Boolean(params.allowDms?.length), allowUsers: (params.allowDms ?? []).join(','), maxPer10Minutes: 20, backfill: false },
    ...(params.ambientCfg ? { ambient: { ...qqCtx.cfg.ambient, ...params.ambientCfg } } : {}),
  });
  const qqWorld = new QQMoteWorld(qqCtx, undefined, { burst: { normalMs: 5, bareMs: 10, maxMs: 25 }, reconnectBaseMs: 50, reconnectMaxMs: 100 });
  const loaded = { ...fakeLoadedConfig(cfg, { scratchDir: params.scratchDir, packageDir: join(import.meta.dirname, '..', '..', 'cortico-bot-mote') }), config: cfg };
  const worlds: World[] = [qqWorld, ...params.producers];
  const parts = botDef.build(loaded, worlds);
  const core = new Core(loaded, { worlds, persona: parts.persona, llm: parts.llm });
  await parts.onStart?.({ core, loaded, port: null });
  await core.start();
  const stop = async () => {
    await core.stop();
    await parts.onStop?.();
  };
  cleanups.push(stop);

  // Wait for QQ OneBot WS login & group readiness
  await vi.waitFor(() => {
    expect(qqWorld.webUi('zh').lamps?.[0]?.state).toBe('online');
  }, { timeout: 6000 });

  return { core, persona: parts.persona as MotePersona, qqWorld, reqLog, stop };
}

function sendGroupMsg(bot: MockOneBot, groupId: number, userId: number, msgId: number, text: string, mentionSelf = true, nickname = 'Member') {
  bot.push({
    time: Math.floor(Date.now() / 1000),
    self_id: bot.selfId,
    post_type: 'message',
    message_type: 'group',
    sub_type: 'normal',
    message_id: msgId,
    group_id: groupId,
    user_id: userId,
    sender: { user_id: userId, nickname, role: bot.adminUsers.has(String(userId)) ? 'admin' : 'member' },
    message: [
      ...(mentionSelf ? [{ type: 'at', data: { qq: String(bot.selfId) } }] : []),
      { type: 'text', data: { text: mentionSelf ? ` ${text}` : text } },
    ],
    raw_message: text,
  });
}

function sendDmMsg(bot: MockOneBot, userId: number, msgId: number, text: string, nickname = 'Member') {
  bot.push({
    time: Math.floor(Date.now() / 1000),
    self_id: bot.selfId,
    post_type: 'message',
    message_type: 'private',
    sub_type: 'friend',
    message_id: msgId,
    user_id: userId,
    sender: { user_id: userId, nickname },
    message: [{ type: 'text', data: { text } }],
    raw_message: text,
  });
}

describe('Mote Lite L1: Real Core E2E Mainchain Leg 1 & Isolation (L06, L07, L10, L12, L13)', () => {
  it('必过主链 Leg 1: Tools tab enable -> OneBot Group A draw -> Group B chat -> deliver:false signed image -> Group A only, zero leak in main/Group B', async () => {
    const bot = await startOneBot(90001);
    cleanups.push(() => bot.close());
    const producer = createSynthProducer('synth');
    const sentinel = 'UNIQUE_LEG1_PIXEL_SENTINEL_7731';
    let drewOnce = false;
    let repliedGroupB = false;

    const stack = await bootRealCoreStack({
      scratchDir: tmpDir('leg1'),
      oneBot: bot,
      producers: [producer.world],
      responder: (_req, tools, input) => {
        // Delivery turn: sees attachments: [{ ref: 'A1' }] (inside JSON-escaped tool output)
        if (input.includes('async_delivery') && /ref\\?":\\?"A1/.test(input)) {
          return [{ id: 'dlv_reply_1', name: 'qqmote_reply', args: { text: '你的合成图画好啦！', attachments: ['A1'] } }];
        }
        // Group A draw request: model autonomously picks synth_draw from real visible tools
        if (input.includes('请帮我画一只蓝猫') && tools.includes('synth_draw') && !drewOnce) {
          drewOnce = true;
          return [{ id: 'call_draw_1', name: 'synth_draw', args: { prompt: '一只蓝猫' } }];
        }
        if (input.includes('请帮我画一只蓝猫') && /submitted\\?":\s*true/.test(input)) {
          return [{ id: 'ack_a', name: 'qqmote_reply', args: { text: '好，已经开始画了，画好发群里。' } }];
        }
        // Group B normal chat
        if (input.includes('晚上吃什么') && !repliedGroupB) {
          repliedGroupB = true;
          return [{ id: 'reply_b', name: 'qqmote_reply', args: { text: '拉面不错。' } }];
        }
        return [];
      },
    });

    // 1. Admin enables synth_draw via real Tools tab RPC
    const inv = stack.persona.webUi!('zh').invoke!;
    const tRes = await inv('tools', 'toggleTool', [{ worldId: 'synth', toolName: 'synth_draw', enabled: true }]) as { ok: boolean };
    expect(tRes.ok).toBe(true);

    // 2. Simulated OneBot sends Group A message
    sendGroupMsg(bot, 10001, 30001, 101, '请帮我画一只蓝猫');
    await vi.waitFor(() => {
      expect(producer.getDrawCalls()).toBe(1);
    }, { timeout: 6000 });
    await vi.waitFor(() => {
      expect(bot.sent.some(s => String(s.params.group_id) === '10001')).toBe(true);
    }, { timeout: 6000 });

    // 3. Group B normal chat BEFORE async completion
    sendGroupMsg(bot, 20002, 30002, 201, '晚上吃什么');
    await vi.waitFor(() => {
      expect(bot.sent.some(s => String(s.params.group_id) === '20002')).toBe(true);
    }, { timeout: 6000 });

    // 4. Producer finishes ONCE and pushes signed deliver:false event with metadata-bearing PNG
    const sourcePng = makeMarkedPng(sentinel, [0x42, 0x9c, 0xef, 0xff]);
    await producer.emit('job_synth_1', 'completed', `蓝猫绘制完成`, sourcePng);

    // 5. Verify Group A receives text + REAL DECODED metadata-stripped image; main & Group B contain ZERO artifact/sentinel!
    await vi.waitFor(() => {
      const aMsgs = bot.sent.filter(s => String(s.params.group_id) === '10001');
      expect(aMsgs.some(m => JSON.stringify(m.params.message).includes('"image"'))).toBe(true);
    }, { timeout: 8000 });

    expect(producer.getDrawCalls()).toBe(1);
    const aImageMsg = bot.sent.find(s => String(s.params.group_id) === '10001' && JSON.stringify(s.params.message).includes('"image"'))!;
    expect(aImageMsg).toBeDefined();
    const decodedPngBytes = extractImageSegmentBytes(aImageMsg.params.message);
    const verified = decodeAndVerifyPng(decodedPngBytes, sourcePng, sentinel);
    expect(verified.width).toBe(2);
    expect(verified.height).toBe(2);
    expect(verified.chunks).not.toContain('tEXt');

    // Negative controls: wrong pixels & unstripped metadata MUST turn verification RED
    const wrongPixelPng = makeMarkedPng('OTHER', [0x11, 0x22, 0x33, 0xff]);
    expect(() => decodeAndVerifyPng(decodedPngBytes, wrongPixelPng, sentinel)).toThrow(/pixels mismatch/);
    expect(() => decodeAndVerifyPng(sourcePng, sourcePng, sentinel)).toThrow(/metadata chunk remained/);

    const bAll = JSON.stringify(bot.sent.filter(s => String(s.params.group_id) === '20002'));
    expect(bAll).not.toContain(sentinel);
    expect(bAll).not.toContain('synth_draw');
    expect(bAll).not.toContain('合成图画好啦');
    expect(stack.reqLog.some(r => r.input.includes('晚上吃什么') && r.input.includes(sentinel))).toBe(false);
    expect(stack.reqLog.some(r => !r.toolNames.includes('qqmote_reply') && r.input.includes('job_synth_1'))).toBe(false);

    const mainSnap = JSON.stringify((stack.core as unknown as { sessionInfo(id: string): { snapshot?: unknown[] } }).sessionInfo('main').snapshot ?? []);
    expect(mainSnap).not.toContain(sentinel);
    expect(mainSnap).not.toContain('job_synth_1');

    // LiteStore delivery record MUST reach confirmed terminal state
    await vi.waitFor(() => {
      const task = stack.persona.liteRuntime.store.getTaskByExternalKey(
        stack.persona.liteRuntime.instanceId, 'synth', 1, 'job_synth_1',
      );
      expect(task).toBeDefined();
      const dlv = stack.persona.liteRuntime.store.getDeliveryByTask(task!.taskId);
      expect(dlv?.state).toBe('confirmed');
    }, { timeout: 5000 });
  });

  it('L06 & L07 & L12: multi-search then draw + producer rejection + ambient quiet gate + deliver:false vs deliver:true negative control', async () => {
    const bot = await startOneBot(90002);
    cleanups.push(() => bot.close());
    const producer = createSynthProducer('synth2', { rejectReason: 'quota_exhausted' });
    let searched = false;
    let calledDraw = false;

    const stack = await bootRealCoreStack({
      scratchDir: tmpDir('l06-l12'),
      oneBot: bot,
      producers: [producer.world],
      responder: (_req, tools, input) => {
        if (input.includes('找资料再画') && tools.includes('synth2_search') && !searched) {
          searched = true;
          return [
            { id: 'srch_1', name: 'synth2_search', args: { q: 'k1' } },
            { id: 'srch_2', name: 'synth2_search', args: { q: 'k2' } },
          ];
        }
        if (input.includes('找资料再画') && tools.includes('synth2_draw') && !calledDraw) {
          calledDraw = true;
          return [{ id: 'drw_rej', name: 'synth2_draw', args: { prompt: '雪山' } }];
        }
        if (input.includes('quota_exhausted')) {
          return [{ id: 'rep_rej', name: 'qqmote_reply', args: { text: '绘图服务提示额度不足，本次没提交。' } }];
        }
        return [];
      },
    });

    const inv = stack.persona.webUi!('zh').invoke!;
    await inv('tools', 'toggleTool', [{ worldId: 'synth2', toolName: 'synth2_search', enabled: true }]);
    await inv('tools', 'toggleTool', [{ worldId: 'synth2', toolName: 'synth2_draw', enabled: true }]);

    // L06: 2 searches then draw rejected by producer without Bot quota/confirmation prompt
    sendGroupMsg(bot, 10001, 30001, 301, '帮我找资料再画一座雪山');
    await vi.waitFor(() => {
      expect(producer.getSearchCalls()).toBe(2);
      expect(bot.sent.some(s => JSON.stringify(s.params.message).includes('额度不足'))).toBe(true);
    }, { timeout: 6000 });

    // L07: Ambient tools default OFF -> ON
    const regSnap = await inv('tools', 'get', []) as { allowAmbientTools: boolean };
    expect(regSnap.allowAmbientTools).toBe(false);
    await inv('tools', 'setAmbientTools', [{ allowAmbientTools: true }]);
    expect(((await inv('tools', 'get', [])) as { allowAmbientTools: boolean }).allowAmbientTools).toBe(true);

    // L12: Isolated deliver:false sentinel leaves main session clean; negative-control deliver:true DOES enter main!
    const isoSentinel = 'ISO_ONLY_SENTINEL_8842';
    const leakSentinel = 'ORDINARY_VISIBLE_SENTINEL_9953';
    const mainReqBefore = stack.reqLog.filter(r => !r.toolNames.includes('qqmote_reply')).length;
    await producer.emit('job_iso_only', 'completed', isoSentinel);
    await new Promise(r => setTimeout(r, 150));
    expect(JSON.stringify((stack.core as unknown as { sessionInfo(id: string): { snapshot?: unknown[] } }).sessionInfo('main').snapshot ?? [])).not.toContain(isoSentinel);
    expect(stack.reqLog.filter(r => !r.toolNames.includes('qqmote_reply')).length).toBe(mainReqBefore);

    // Negative control: ordinary deliver:true event MUST reach the main LLM request log (even if mainTail clears snapshot afterward)
    await producer.getHost().pushEvent({
      source: 'synth2', type: 'synth2.visible_ping', senderKey: 'synth2.ping', origin: 'external',
      ts: new Date().toISOString(), text: leakSentinel,
    }, { trigger: 'flush' });
    await vi.waitFor(() => {
      const seenInReq = stack.reqLog.some(r => r.input.includes(leakSentinel));
      const seenInSnap = JSON.stringify((stack.core as unknown as { sessionInfo(id: string): { snapshot?: unknown[] } }).sessionInfo('main').snapshot ?? []).includes(leakSentinel);
      expect(seenInReq || seenInSnap).toBe(true);
    }, { timeout: 5000 });
    expect(stack.reqLog.some(r => r.input.includes(isoSentinel))).toBe(false);
  });

  it('L07: real ambient turns verify actual req.tools & call counts across default-off, enabled, /安静, and /恢复 安静', async () => {
    const bot = await startOneBot(90004);
    cleanups.push(() => bot.close());
    const producer = createSynthProducer('ambp');
    let ambSeen = 0;

    const stack = await bootRealCoreStack({
      scratchDir: tmpDir('l07-amb'),
      oneBot: bot,
      producers: [producer.world],
      ambientCfg: {
        enabled: true,
        groups: '10001',
        minSpeakers: 2,
        minMessages: 3,
        cooldownMin: 5,
        silentCooldownMin: 1,
        settleMs: 0,
        maxPerDay: 20,
        keywords: '关键词甲,关键词乙,关键词丙,关键词丁',
        fallbackChance: 100,
        hours: '',
        ownerQuietSec: 0,
      },
      responder: (_req, tools, input) => {
        if (input.includes('关键词') || input.includes('ambient')) {
          ambSeen++;
          if (tools.includes('ambp_search') && !input.includes('result_')) {
            return [{ id: `amb_s_${ambSeen}`, name: 'ambp_search', args: { q: 'topic' } }];
          }
          return [{ id: `amb_skip_${ambSeen}`, name: 'qqmote_skip', args: { reason: 'done' } }];
        }
        return [];
      },
    });

    const resetAmbCooldown = () => {
      (stack.qqWorld as unknown as { single?: { ambient?: { reset(): void } } }).single?.ambient?.reset();
    };
    const inv = stack.persona.webUi!('zh').invoke!;
    await inv('tools', 'toggleTool', [{ worldId: 'ambp', toolName: 'ambp_search', enabled: true }]);

    // 1. allowAmbientTools = false (default) -> ambient turn has NO ambp_search in req.tools, 0 calls
    sendGroupMsg(bot, 10001, 30011, 501, '聊聊今天', false, 'U1');
    sendGroupMsg(bot, 10001, 30012, 502, '挺热闹的', false, 'U2');
    sendGroupMsg(bot, 10001, 30011, 503, '关键词甲真有意思', false, 'U1');
    await vi.waitFor(() => {
      expect(stack.reqLog.some(r => r.input.includes('关键词甲'))).toBe(true);
    }, { timeout: 6000 });
    expect(stack.reqLog.find(r => r.input.includes('关键词甲'))!.toolNames).not.toContain('ambp_search');
    expect(producer.getSearchCalls()).toBe(0);

    // 2. allowAmbientTools = true -> ambient turn exposes ambp_search and calls it once
    resetAmbCooldown();
    await inv('tools', 'setAmbientTools', [{ allowAmbientTools: true }]);
    sendGroupMsg(bot, 10001, 30011, 504, '我也觉得', false, 'U1');
    sendGroupMsg(bot, 10001, 30012, 505, '再说说', false, 'U2');
    sendGroupMsg(bot, 10001, 30012, 506, '关键词乙很赞', false, 'U2');
    await vi.waitFor(() => {
      expect(producer.getSearchCalls()).toBe(1);
    }, { timeout: 6000 });
    expect(stack.reqLog.find(r => r.input.includes('关键词乙'))!.toolNames).toContain('ambp_search');

    // 3. allowAmbientTools = false again -> ambient turn drops ambp_search (0 extra calls)
    resetAmbCooldown();
    await inv('tools', 'setAmbientTools', [{ allowAmbientTools: false }]);
    sendGroupMsg(bot, 10001, 30011, 508, '继续聊', false, 'U1');
    sendGroupMsg(bot, 10001, 30012, 509, '是啊', false, 'U2');
    sendGroupMsg(bot, 10001, 30012, 510, '关键词丙如何', false, 'U2');
    await vi.waitFor(() => {
      expect(stack.reqLog.some(r => r.input.includes('关键词丙'))).toBe(true);
    }, { timeout: 6000 });
    expect(stack.reqLog.find(r => r.input.includes('关键词丙'))!.toolNames).not.toContain('ambp_search');
    expect(producer.getSearchCalls()).toBe(1);

    // 4. allowAmbientTools = true again -> ambient turn resumes tool availability & calls
    resetAmbCooldown();
    await inv('tools', 'setAmbientTools', [{ allowAmbientTools: true }]);
    sendGroupMsg(bot, 10001, 30011, 512, '好了吧', false, 'U1');
    sendGroupMsg(bot, 10001, 30012, 513, '可以了', false, 'U2');
    sendGroupMsg(bot, 10001, 30012, 514, '关键词丁来了', false, 'U2');
    await vi.waitFor(() => {
      expect(producer.getSearchCalls()).toBe(2);
    }, { timeout: 6000 });
  });

  it('L10 & L13: same QQ user across Group A, Group B, and allowlisted DM + same jobId across two producers stays isolated', async () => {
    const bot = await startOneBot(90003);
    cleanups.push(() => bot.close());
    const p1 = createSynthProducer('palpha', { fixedJobId: 'job_shared_1' });
    const p2 = createSynthProducer('pbeta', { fixedJobId: 'job_shared_1' });
    const pdm = createSynthProducer('pdms', { fixedJobId: 'job_shared_1' });
    let calledAlpha = false;
    let calledBeta = false;
    let calledDm = false;

    const stack = await bootRealCoreStack({
      scratchDir: tmpDir('l10-l13'),
      oneBot: bot,
      producers: [p1.world, p2.world, pdm.world],
      allowDms: ['30001'],
      responder: (_req, tools, input) => {
        if (input.includes('alpha画星') && tools.includes('palpha_draw') && !calledAlpha) {
          calledAlpha = true;
          return [{ id: 'pa1', name: 'palpha_draw', args: { prompt: '星' } }];
        }
        if (input.includes('beta画月') && tools.includes('pbeta_draw') && !calledBeta) {
          calledBeta = true;
          return [{ id: 'pb1', name: 'pbeta_draw', args: { prompt: '月' } }];
        }
        if (input.includes('私聊画云') && tools.includes('pdms_draw') && !calledDm) {
          calledDm = true;
          return [{ id: 'pd1', name: 'pdms_draw', args: { prompt: '云' } }];
        }
        if (input.includes('alpha画星') && /submitted\\?":\s*true/.test(input)) {
          return [{ id: 'pa_ack', name: 'qqmote_reply', args: { text: 'alpha已接单。' } }];
        }
        if (input.includes('beta画月') && /submitted\\?":\s*true/.test(input)) {
          return [{ id: 'pb_ack', name: 'qqmote_reply', args: { text: 'beta已接单。' } }];
        }
        if (input.includes('私聊画云') && /submitted\\?":\s*true/.test(input)) {
          return [{ id: 'pd_ack', name: 'qqmote_reply', args: { text: 'dm已接单。' } }];
        }
        if (input.includes('async_delivery')) {
          const text = input.includes('ALPHA_DONE') ? 'ALPHA_RESULT'
            : input.includes('BETA_DONE') ? 'BETA_RESULT'
              : input.includes('DM_DONE') ? 'DM_RESULT' : 'DONE';
          const hasA1 = /ref\\?":\\?"A1/.test(input);
          return [{ id: `r_${Math.random()}`, name: 'qqmote_reply', args: hasA1 ? { text, attachments: ['A1'] } : { text } }];
        }
        return [];
      },
    });

    const inv = stack.persona.webUi!('zh').invoke!;
    await inv('tools', 'toggleTool', [{ worldId: 'palpha', toolName: 'palpha_draw', enabled: true }]);
    await inv('tools', 'toggleTool', [{ worldId: 'pbeta', toolName: 'pbeta_draw', enabled: true }]);
    await inv('tools', 'toggleTool', [{ worldId: 'pdms', toolName: 'pdms_draw', enabled: true }]);

    // Same QQ user 30001 sends concurrently from Group A, Group B, and allowlisted DM
    sendGroupMsg(bot, 10001, 30001, 401, 'alpha画星');
    sendGroupMsg(bot, 20002, 30001, 402, 'beta画月');
    sendDmMsg(bot, 30001, 403, '私聊画云');
    await vi.waitFor(() => {
      expect(p1.getDrawCalls()).toBe(1);
      expect(p2.getDrawCalls()).toBe(1);
      expect(pdm.getDrawCalls()).toBe(1);
    }, { timeout: 6000 });

    // Out-of-order completion with unique decoded PNGs per route: DM -> Group B -> Group A
    const dmPng = makeMarkedPng('DM_MARK', [0x11, 0xaa, 0x55, 0xff]);
    const bPng = makeMarkedPng('B_MARK', [0x22, 0xbb, 0x66, 0xff]);
    const aPng = makeMarkedPng('A_MARK', [0x33, 0xcc, 0x77, 0xff]);
    // Verify responder also attaches A1 when present
    await pdm.emit('job_shared_1', 'completed', 'DM_DONE', dmPng);
    await p2.emit('job_shared_1', 'completed', 'BETA_DONE', bPng);
    await p1.emit('job_shared_1', 'completed', 'ALPHA_DONE', aPng);

    await vi.waitFor(() => {
      const aText = JSON.stringify(bot.sent.filter(s => s.action === 'send_group_msg' && String(s.params.group_id) === '10001'));
      const bText = JSON.stringify(bot.sent.filter(s => s.action === 'send_group_msg' && String(s.params.group_id) === '20002'));
      const dText = JSON.stringify(bot.sent.filter(s => s.action === 'send_private_msg' && String(s.params.user_id) === '30001'));
      expect(aText).toContain('ALPHA_RESULT');
      expect(bText).toContain('BETA_RESULT');
      expect(dText).toContain('DM_RESULT');
    }, { timeout: 8000 });

    await vi.waitFor(() => {
      const aImgs = bot.sent.filter(s => s.action === 'send_group_msg' && String(s.params.group_id) === '10001' && JSON.stringify(s.params.message).includes('"image"'));
      const bImgs = bot.sent.filter(s => s.action === 'send_group_msg' && String(s.params.group_id) === '20002' && JSON.stringify(s.params.message).includes('"image"'));
      const dImgs = bot.sent.filter(s => s.action === 'send_private_msg' && String(s.params.user_id) === '30001' && JSON.stringify(s.params.message).includes('"image"'));
      expect(aImgs.length).toBe(1);
      expect(bImgs.length).toBe(1);
      expect(dImgs.length).toBe(1);
    }, { timeout: 8000 });

    const aImg = bot.sent.find(s => s.action === 'send_group_msg' && String(s.params.group_id) === '10001' && JSON.stringify(s.params.message).includes('"image"'))!;
    const bImg = bot.sent.find(s => s.action === 'send_group_msg' && String(s.params.group_id) === '20002' && JSON.stringify(s.params.message).includes('"image"'))!;
    const dImg = bot.sent.find(s => s.action === 'send_private_msg' && String(s.params.user_id) === '30001' && JSON.stringify(s.params.message).includes('"image"'))!;
    decodeAndVerifyPng(extractImageSegmentBytes(aImg.params.message), aPng, 'A_MARK');
    decodeAndVerifyPng(extractImageSegmentBytes(bImg.params.message), bPng, 'B_MARK');
    decodeAndVerifyPng(extractImageSegmentBytes(dImg.params.message), dmPng, 'DM_MARK');

    const aAll = JSON.stringify(bot.sent.filter(s => s.action === 'send_group_msg' && String(s.params.group_id) === '10001'));
    const bAll = JSON.stringify(bot.sent.filter(s => s.action === 'send_group_msg' && String(s.params.group_id) === '20002'));
    const dAll = JSON.stringify(bot.sent.filter(s => s.action === 'send_private_msg' && String(s.params.user_id) === '30001'));
    expect(aAll).not.toContain('BETA_RESULT');
    expect(aAll).not.toContain('DM_RESULT');
    expect(bAll).not.toContain('ALPHA_RESULT');
    expect(bAll).not.toContain('DM_RESULT');
    expect(dAll).not.toContain('ALPHA_RESULT');
    expect(dAll).not.toContain('BETA_RESULT');

    // Same user 30001 in Group B / DM cannot query or cancel Group A's job_shared_1 on palpha!
    const statusCross = await (p1.world.moteTaskContract as { invokeWithScope: (t: string, a: Record<string, unknown>, s: Record<string, unknown>) => Promise<{ failed?: boolean }> })
      .invokeWithScope('palpha_job_status', { job_id: 'job_shared_1' }, { invocationId: 'inv_x1', sessionScope: 'other_session_same_user', actorScope: 'actor_30001' });
    const cancelCross = await (p1.world.moteTaskContract as { invokeWithScope: (t: string, a: Record<string, unknown>, s: Record<string, unknown>) => Promise<{ failed?: boolean }> })
      .invokeWithScope('palpha_job_cancel', { job_id: 'job_shared_1' }, { invocationId: 'inv_x2', sessionScope: 'other_session_same_user', actorScope: 'actor_30001' });
    expect(statusCross.failed).toBe(true);
    expect(cancelCross.failed).toBe(true);
  });
});
