/**
 * L1 收尾回归测试（S1）：QQ 渠道在正文已确认、首张附件尚无 attempting 时重启恢复，
 * 只续发未尝试附件，绝不重复发送正文（模拟平台发送次数 = 文字 1 次、图片 1 次）。
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { World } from 'cortico/core/types.ts';
import { fakeLoadedConfig, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import botDef from '../../cortico-bot-mote/index.ts';
import { MotePersona } from '../../cortico-bot-mote/persona/persona.ts';
import qqDef from '../src/index.ts';
import { QQMoteWorld } from '../src/world.ts';
import { ChatLimits } from '../src/limits.ts';
import { DeliveryBindingsStore } from '../src/delivery-bindings.ts';

const dirs: string[] = [];
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.useRealTimers();
  for (const fn of cleanups.splice(0).reverse()) fn();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `qqm-l1-s1-${label}-`));
  dirs.push(d);
  return d;
}

function makeTinyPng(): Buffer {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54,
    0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

describe('S1 (QQ attachment-only resume): Zero duplicate body text after crash between text accepted and image attempting', () => {
  it.each(['restart', 'last-slot'])('sends text once and image once: %s', async (scenario) => {
    vi.useFakeTimers();
    const baseNow = Date.UTC(2026, 11, 23, 7, 0, 0);
    vi.setSystemTime(baseNow);

    const qqDir = tmpDir('qq');
    const botDir = tmpDir('bot');
    const store = new DeliveryBindingsStore(qqDir);
    const ctx = fakeWorldContext(qqDef, { scratchDir: qqDir });
    const world = new QQMoteWorld(ctx);
    cleanups.push(() => store.close());

    const textSends: Array<{ group: string; replyTo?: string; text: string }> = [];
    const mediaSends: Array<{ replyTo?: string; name: string }> = [];
    let failBeforeFirstMedia = true;
    const routeMap = new Map<string, (provided: string, text: string, cancel?: AbortSignal, s?: unknown, sf?: unknown, atts?: string[]) => Promise<{ delivery?: string; failed?: boolean; messageId?: string; items?: Array<Record<string, unknown>>; text: string }>>();
    const skipMap = new Map<string, unknown>();

    const fakeDriver = {
      send: async (group: string, replyTo: string | undefined, text: string) => {
        textSends.push({ group, replyTo, text });
        return { kind: 'confirmed' as const, id: `m_txt_${textSends.length}` };
      },
      sendPrivate: async () => ({ kind: 'confirmed' as const, id: 'pm_1' }),
      sendMediaUnit: async (opts: { replyTo?: string; unit?: { name: string }; name?: string }) => {
        mediaSends.push({ replyTo: opts.replyTo, name: opts.unit?.name ?? opts.name ?? 'img.png' });
        return { kind: 'confirmed' as const, id: `m_img_${mediaSends.length}` };
      },
      stop: () => {},
    };

    let currentPersona: MotePersona | undefined;
    cleanups.push(() => { currentPersona?.stop(); currentPersona = undefined; });

    const makeFakePersona = () => {
      const cfg = botDef.defaults();
      cfg.logging.stdout = 'error';
      cfg.mote.sceneSources = ['qqmote'];
      const loaded = { ...fakeLoadedConfig(cfg, { scratchDir: botDir, packageDir: join(import.meta.dirname, '../../cortico-bot-mote') }), config: cfg };
      const p = new MotePersona(loaded, [world as unknown as World]);
      vi.spyOn((p as unknown as { fork: { port: { getLinkSession: () => string } } }).fork.port, 'getLinkSession').mockReturnValue('sess_s1');
      (p as unknown as { syncDeliveryBridges: () => void }).syncDeliveryBridges();
      return p;
    };

    const fakeChat = {
      proof: () => ({ session: 'sess_s1' }),
      negotiatedCapabilities: ['deferred-delivery', 'attachments', 'room-policy'],
      resolveArtifact: async (_sess: string, convKind: 'group' | 'dm', opaqueConv: string, ref: string, grantId: string) => {
        const onResolve = (currentPersona as unknown as {
          fork: { port: { onResolveArtifact: (raw: Record<string, unknown>, link: { session: string }) => { error?: string; text?: string } } };
        }).fork.port.onResolveArtifact;
        const raw = onResolve({
          ref,
          grantId,
          conversationKind: convKind,
          conversationId: opaqueConv,
        }, { session: 'sess_s1' });
        if (raw.error || !raw.text) return { ok: false as const, error: raw.error ?? 'not_found' };
        const parsed = JSON.parse(raw.text) as { artifactId: string; name: string; mime: string; mediaKind: 'image'; base64: string };
        return {
          ok: true as const,
          artifactId: parsed.artifactId,
          name: parsed.name,
          mime: parsed.mime,
          mediaKind: parsed.mediaKind,
          bytes: Buffer.from(parsed.base64, 'base64'),
        };
      },
      requestDeliveryTurn: async (req: {
        deliveryIds: string[];
        grantId: string;
        turn: string;
        conversation: { kind: 'group' | 'dm'; id: string; thread: null };
        identityEpoch: number;
        askConfirmationOnly?: boolean;
        skipTextMessageId?: string;
      }) => {
        const route = routeMap.get(req.turn)!;
        const nativeReply = {
          name: 'qqmote_reply',
          description: 'reply',
          tags: ['speak'],
          endsTurn: true,
          parameters: {
            type: 'object',
            additionalProperties: false,
            properties: { turn: { type: 'string' }, text: { type: 'string' }, attachments: { type: 'array', items: { type: 'string' } } },
            required: ['turn', 'text'],
          },
          handler: async (args: Record<string, unknown>) => {
            const out = await route(req.turn, String(args.text ?? ''), undefined, undefined, undefined, args.attachments as string[] | undefined);
            return {
              failed: out.failed,
              text: JSON.stringify({
                protocol: 'chat-turn',
                v: 1,
                delivery: out.failed ? 'rejected' : out.delivery ?? 'unknown',
                ...(out.messageId ? { messageId: out.messageId } : {}),
                ...(out.items?.length ? { items: out.items } : {}),
              }),
            };
          },
        };
        const fakeCore = {
          spawnFork: async (opts: { tools: Array<{ name: string; handler: (a: Record<string, unknown>, c: Record<string, unknown>) => Promise<{ text: string }> }>; messages: unknown[] }) => {
            const reply = opts.tools.find(t => t.name === 'qqmote_reply')!;
            const frame = JSON.stringify(opts.messages);
            const refs = [...new Set([...frame.matchAll(/\\?"ref\\?":\\?"(A\d+)\\?"/g)].map(m => m[1]))];
            await reply.handler({ text: '画好了，请查收！', attachments: refs }, {});
          },
        };
        (currentPersona as unknown as { coreHost: unknown }).coreHost = { ...fakeCore, config: {} };
        const onDeliveryTurn = (currentPersona as unknown as {
          fork: { port: { onDeliveryTurn: (raw: Record<string, unknown>, ctx: { tools: unknown[] }, link: { session: string; reply: string; auxiliary: Map<string, string> }) => Promise<{ text: string }> } };
        }).fork.port.onDeliveryTurn;
        const turnOut = await onDeliveryTurn({
          deliveryIds: req.deliveryIds,
          grantId: req.grantId,
          replyTicket: `tk_${req.grantId}`,
          conversation: req.conversation,
          askConfirmationOnly: req.askConfirmationOnly === true,
          ...(req.skipTextMessageId ? { skipTextMessageId: req.skipTextMessageId } : {}),
        }, { tools: [nativeReply] }, { session: 'sess_s1', reply: 'qqmote_reply', auxiliary: new Map() });
        const parsed = JSON.parse(turnOut.text) as { ok?: boolean; delivery?: string; error?: string };
        return { ok: parsed.ok === true, delivery: parsed.delivery ?? 'rejected', error: parsed.error };
      },
    };

    const internal = world as unknown as {
      account: string;
      deliveryBindings: typeof store;
      single: { isOnline: () => boolean; chat: typeof fakeChat; routes: typeof routeMap; skips: typeof skipMap; driver: typeof fakeDriver; dms: Map<string, unknown> };
    };
    internal.account = 'bot_acc_1';
    internal.deliveryBindings = store;
    internal.single = {
      isOnline: () => true,
      chat: fakeChat,
      routes: routeMap,
      skips: skipMap,
      driver: fakeDriver,
      queue: { revoke: () => {}, stop: async () => {} },
      mediaCache: { clear: () => {} },
      ambient: { reset: () => {} },
      monitor: { close: () => {} },
      dms: new Map(),
    } as never;

    const bnd = store.registerBinding({
      account: 'bot_acc_1',
      conversationKind: 'group',
      conversationId: '10001',
      opaqueConvId: 'conv_s1',
      requesterUserId: '30001',
      triggerMsgId: 'orig_1',
      triggerVersion: 1,
      taskId: 't_s1_qq',
      requiresAttachment: true,
      ttlMs: 24 * 60 * 60_000,
    });

    currentPersona = makeFakePersona();
    const { task } = currentPersona.liteRuntime.store.createAcceptedTask({
      taskId: 't_s1_qq',
      invocationId: 'inv_s1_qq',
      instanceId: 'inst_s1',
      channelWorldId: 'qqmote',
      producerWorldId: 'synth',
      producerEpoch: 1,
      externalJobId: 'job_s1_qq',
      bindingId: bnd.bindingId,
      sessionKey: 'sess_grp_s1',
      conversationKind: 'group',
      conversationId: 'conv_s1',
      requesterKey: 'actor_u1',
      isAutonomous: false,
      toolName: 'synth_draw',
      state: 'accepted',
      summaryText: 'draw s1',
      expiresAtMs: baseNow + 7 * 24 * 60 * 60_000,
      nowMs: baseNow,
    });
    const png = makeTinyPng();
    const art = currentPersona.liteRuntime.store.registerArtifact({
      taskId: task.taskId,
      sourceKind: 'task',
      sourceWorldId: 'synth',
      sessionKey: 'sess_grp_s1',
      conversationKind: 'group',
      conversationId: 'conv_s1',
      requesterKey: 'actor_u1',
      displayName: 's1.png',
      mime: 'image/png',
      mediaKind: 'image',
      sizeBytes: png.length,
      sha256: createHash('sha256').update(png).digest('hex'),
      metadataStripped: true,
      publicStatus: 'private',
      createdAtMs: baseNow,
      expiresAtMs: baseNow + 7 * 24 * 60 * 60_000,
    }, png);
    const { delivery } = currentPersona.liteRuntime.store.completeTaskAndEnqueueDelivery({
      task,
      eventDedupKey: 'dedup_s1_qq',
      status: 'completed',
      summaryText: 'done s1',
      artifactIds: [art.artifactId],
      artifactFailures: [],
      identityEpoch: bnd.identityEpoch,
      nowMs: baseNow,
    });

    if (scenario === 'last-slot') {
      const limits = new ChatLimits({ ...ctx.cfg.limits, maxSendsPer5Minutes: 12 } as never, 'UTC', () => {});
      for (let i = 0; i < 11; i++) expect(limits.claimSend(baseNow)).toBe(true);
      Object.assign(internal.single, { groups: { lanes: () => [{
        group: '10001', sendWindow: () => limits.sendWindowSnapshot(Date.now()), getLimits: () => limits,
      }] } });
      const persona = currentPersona;
      const drain = () => (persona as unknown as { drainPendingDeliveries(): Promise<void> }).drainPendingDeliveries();
      const calls = vi.spyOn(fakeChat, 'requestDeliveryTurn');
      await drain();
      expect(textSends).toHaveLength(1);
      expect(mediaSends).toHaveLength(0);
      expect(persona.liteRuntime.store.getDelivery(delivery!.deliveryId)).toMatchObject({
        state: 'waiting_channel', resumeTextMessageId: 'm_txt_1', attempts: 0,
      });
      vi.setSystemTime(baseNow + 5_000);
      await drain();
      expect(calls).toHaveBeenCalledTimes(1);
      vi.setSystemTime(baseNow + 301_000);
      await drain();
      expect(textSends).toHaveLength(1);
      expect(mediaSends).toHaveLength(1);
      expect(mediaSends[0].replyTo).toBe('m_txt_1');
      expect(persona.liteRuntime.store.getDelivery(delivery!.deliveryId)?.state).toBe('confirmed');
      return;
    }

    // Attempt 1: crash right after text confirmed & before image 1 attempting (leaves state = 'sending' in SQLite)
    const origResolve = fakeChat.resolveArtifact;
    const origUpdateState = currentPersona.liteRuntime.store.updateDeliveryState.bind(currentPersona.liteRuntime.store);
    let crashedMidSend = false;
    vi.spyOn(currentPersona.liteRuntime.store, 'updateDeliveryState').mockImplementation((id, patch) => {
      if (crashedMidSend) return;
      return origUpdateState(id, patch);
    });
    fakeChat.resolveArtifact = async (...args) => {
      if (failBeforeFirstMedia) {
        failBeforeFirstMedia = false;
        crashedMidSend = true;
        throw new Error('simulated crash before image attempting');
      }
      return origResolve(...args);
    };
    await (currentPersona as unknown as { drainPendingDeliveries: () => Promise<void> }).drainPendingDeliveries();
    expect(textSends).toHaveLength(1);
    expect(mediaSends).toHaveLength(0);
    expect(currentPersona.liteRuntime.store.getDelivery(delivery!.deliveryId)!.state).toBe('sending');
    currentPersona.stop();

    // Restart 1
    vi.setSystemTime(baseNow + 1_000);
    currentPersona = makeFakePersona();
    currentPersona.liteRuntime.store.recoverOnStart(baseNow + 1_000);
    const r1 = currentPersona.liteRuntime.store.getDelivery(delivery!.deliveryId)!;
    expect(r1.state).toBe('pending');
    expect(r1.resumeTextMessageId).toBe('m_txt_1');
    currentPersona.stop();

    // Restart 2 + drain: must send ONLY image 1 (replying to m_txt_1), ZERO second text!
    vi.setSystemTime(baseNow + 2_000);
    currentPersona = makeFakePersona();
    currentPersona.liteRuntime.store.recoverOnStart(baseNow + 2_000);
    await (currentPersona as unknown as { drainPendingDeliveries: () => Promise<void> }).drainPendingDeliveries();
    expect(textSends).toHaveLength(1);
    expect(mediaSends).toHaveLength(1);
    expect(mediaSends[0].replyTo).toBe('m_txt_1');
    const r2 = currentPersona.liteRuntime.store.getDelivery(delivery!.deliveryId)!;
    expect(r2.state).toBe('confirmed');
    expect(r2.resumeTextMessageId).toBeUndefined();
    currentPersona.stop();

    // Restart 3 + drain: ZERO further sends
    vi.setSystemTime(baseNow + 3_000);
    currentPersona = makeFakePersona();
    currentPersona.liteRuntime.store.recoverOnStart(baseNow + 3_000);
    await (currentPersona as unknown as { drainPendingDeliveries: () => Promise<void> }).drainPendingDeliveries();
    expect(textSends).toHaveLength(1);
    expect(mediaSends).toHaveLength(1);
    currentPersona.stop();
  });
});
