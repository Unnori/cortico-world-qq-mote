/**
 * L1 定点返工“先红后绿”复现测试：R5 (逐次发送严格配额 + 发送点实时复核 + LiteDeliveryRuntime 实时策略检查)。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sendMediaUnits } from '../src/async/transport.ts';
import { ChatLimits } from '../src/limits.ts';
import { LiteDeliveryRuntime } from '../../cortico-bot-mote/persona/lite-delivery.ts';
import { ToolsRegistry } from '../../cortico-bot-mote/persona/tools-registry.ts';
import type { ChatDeliveryBridge, RoomPolicySnapshot } from '../../cortico-bot-mote/persona/tools-schema.ts';
import type { ToolDef, World } from 'cortico/core/types.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `qqm-l1-rw5-${label}-`));
  dirs.push(d);
  return d;
}

describe('Rework R5 (L13/L20): Strict per-attempt rate limiting & live pre-execution policy verification', () => {
  it('blocks media attachments when ChatLimits only has 1 slot left (text consumes the 1 slot, 0 of 4 images sent)', async () => {
    const limits = new ChatLimits({
      maxSendsPer5Minutes: 1,
      minReplyGapSeconds: 0,
      maxRepliesPerMinute: 10,
      maxStickersPerDay: 5,
      maxConsecutiveUnmentioned: 1,
      maxConflictsPer10Minutes: 5,
    } as never, 'UTC', () => {});
    const now = Date.now();
    const res = limits.reserveSend(5, now, { priority: 'delivery', deliveryReserve: 1 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.granted).toBe(1);
    // Simulate text consuming the only granted slot
    expect(res.lease.beginAttempt(now).ok).toBe(true);

    let sentUnits = 0;
    const fakeDriver = {
      sendMediaUnit: async () => {
        sentUnits++;
        return { kind: 'confirmed' as const, id: `m_${sentUnits}` };
      },
    };
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const out = await sendMediaUnits({
      driver: fakeDriver as never,
      transport: { mode: 'base64_ws', nativeAudio: true, nativeVideo: true, isRemoteEndpoint: false },
      targetKind: 'group',
      targetId: '10001',
      checkBeforeSend: () => ({ ok: true }),
      acquireSendSlot: () => {
        const s = res.lease.beginAttempt(Date.now());
        return s.ok ? { ok: true } : { ok: false, reason: 'rate_limited' };
      },
      units: [1, 2, 3, 4].map(i => ({ unitId: `u_${i}`, artifactId: `a_${i}`, kind: 'image' as const, name: `${i}.png`, mime: 'image/png', bytes: png })),
    });
    res.lease.release();
    expect(sentUnits).toBe(0);
    expect(out.results.every(r => r.status === 'skipped')).toBe(true);
  });

  it('LiteDeliveryRuntime re-checks live roomPolicy & turn origin at tool execution time (not build-time snapshot)', async () => {
    const dir = tmpDir('r5-live');
    let execCount = 0;
    const syncAct: ToolDef = {
      name: 'note_save',
      description: 'Save note synchronously.',
      tags: ['act'],
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      handler: async () => { execCount++; return { text: 'saved' }; },
    };
    const world: World = {
      id: 'notes',
      async start() {},
      async stop() {},
      envPromptVars: () => ({}),
      tools: () => [syncAct],
    };
    const reg = new ToolsRegistry({
      dataDir: dir,
      memoryDir: join(dir, 'memory'),
      worlds: () => [world],
      isChatChannelWorld: () => false,
      isChannelTool: () => false,
      ownToolNames: () => [],
      legacyConfig: () => ({ memoryMode: 'off', sceneSources: [] }),
    });
    await reg.toggleTool({ worldId: 'notes', toolName: 'note_save', enabled: true });
    await reg.setAmbientTools(true);

    let livePolicy: RoomPolicySnapshot = { quiet: false, noFiles: false, silence: false, policyEpoch: 1 };
    let originOk = true;
    const bridge: ChatDeliveryBridge = {
      worldId: 'qqmote',
      registerDeliveryBinding: async () => ({ ok: true, bindingId: 'b1', identityEpoch: 1 }),
      notifyDeliveryReady: async () => ({ ok: true }),
      verifyTurnOrigin: () => originOk
        ? { ok: true, platform: 'qq', namespace: 'ns', accountOpaque: 'acc', opaqueConversationId: 'conv1', platformActorKey: 'act1', identityEpoch: 1, roomPolicy: livePolicy }
        : { ok: false, error: 'turn_recalled' },
    };

    const runtime = new LiteDeliveryRuntime({
      instanceHint: 'inst_r5',
      memoryDir: join(dir, 'memory'),
      worlds: () => [world],
      registry: reg,
    });
    try {
      // 1. Ambient tool built while NOT quiet/silenced, then /安静 is turned ON BEFORE handler runs
      const ambientBuilt = runtime.buildSessionTools({
        scene: { key: { source: 'qqmote', scope: 'conv1' }, rawScope: 'conv1', kind: 'group', trigger: 'm1', turn: 't1', reason: 'ambient' } as never,
        channelWorldId: 'qqmote', namespace: 'ns', platform: 'qq', loginAccount: 'acc', identityEpoch: 1,
        triggerMsgId: 'm1', triggerVersion: 1, channelSession: 's1', allowedBlobHandles: [], bridge, isAmbient: true,
      });
      const ambTool = ambientBuilt.tools.find(t => t.name === 'note_save')!;
      expect(ambTool).toBeDefined();

      livePolicy = { quiet: true, noFiles: false, silence: false, policyEpoch: 2 };
      const ambQuietRes = await ambTool.handler({ text: 'hi' }, { signal: undefined } as never);
      expect(typeof ambQuietRes === 'object' && ambQuietRes.failed).toBe(true);
      expect(execCount).toBe(0);

      // 2. Direct mention sync ACT built while normal, then /静默 is turned ON BEFORE handler runs
      livePolicy = { quiet: false, noFiles: false, silence: false, policyEpoch: 3 };
      const directBuilt = runtime.buildSessionTools({
        scene: { key: { source: 'qqmote', scope: 'conv1' }, rawScope: 'conv1', kind: 'group', trigger: 'm2', turn: 't2', reason: 'mention' } as never,
        channelWorldId: 'qqmote', namespace: 'ns', platform: 'qq', loginAccount: 'acc', identityEpoch: 1,
        triggerMsgId: 'm2', triggerVersion: 1, channelSession: 's1', allowedBlobHandles: [], bridge, isAmbient: false,
      });
      const dirTool = directBuilt.tools.find(t => t.name === 'note_save')!;
      livePolicy = { quiet: true, noFiles: true, silence: true, policyEpoch: 4 };
      const dirSilRes = await dirTool.handler({ text: 'hi' }, { signal: undefined } as never);
      expect(typeof dirSilRes === 'object' && dirSilRes.failed).toBe(true);
      expect(execCount).toBe(0);

      // 3. Turn recalled before handler runs
      livePolicy = { quiet: false, noFiles: false, silence: false, policyEpoch: 5 };
      originOk = false;
      const revRes = await dirTool.handler({ text: 'hi' }, { signal: undefined } as never);
      expect(typeof revRes === 'object' && revRes.failed).toBe(true);
      expect(execCount).toBe(0);
    } finally {
      runtime.close();
    }
  });

  it('QQMoteWorld delivery route re-verifies recall (drops reply quote), leave/revoked, and account switch DURING model thinking', async () => {
    const { QQMoteWorld } = await import('../src/world.ts');
    const { DeliveryBindingsStore } = await import('../src/delivery-bindings.ts');
    const { fakeWorldContext } = await import('cortico/extensions/dry-mount.ts');
    const qqDef = (await import('../src/index.ts')).default;

    const dir = tmpDir('r5-thinking');
    const ctx = fakeWorldContext(qqDef, { scratchDir: dir });
    const world = new QQMoteWorld(ctx);
    const store = new DeliveryBindingsStore(dir);
    try {
      const sentCalls: Array<{ group: string; replyTo?: string; text: string }> = [];
      let routeHandler: ((provided: string, text: string, cancel?: AbortSignal, s?: unknown, sf?: unknown, atts?: string[]) => Promise<{ delivery?: string; failed?: boolean; text: string }>) | undefined;
      let capturedTurn = '';

      const fakeDriver = {
        send: async (group: string, replyTo: string | undefined, text: string) => {
          sentCalls.push({ group, replyTo, text });
          return { kind: 'confirmed' as const, id: `m_${sentCalls.length}` };
        },
        sendPrivate: async () => ({ kind: 'confirmed' as const, id: 'pm_1' }),
        sendMediaUnit: async () => ({ kind: 'confirmed' as const, id: 'mu_1' }),
        stop: () => {},
      };

      const routes = new Map<string, typeof routeHandler>();
      const skips = new Map<string, unknown>();
      let onDuringThink: (() => void) | undefined;
      const fakeChat = {
        proof: () => ({ session: 'sess_r5' }),
        negotiatedCapabilities: ['deferred-delivery', 'attachments', 'room-policy'],
        requestDeliveryTurn: async (req: { turn: string }) => {
          capturedTurn = req.turn;
          routeHandler = routes.get(req.turn);
          // Simulate model thinking window where external event occurs BEFORE calling qqmote_reply!
          onDuringThink?.();
          const out = await routeHandler!(req.turn, '这是交付文案', undefined, undefined, undefined, []);
          return { ok: !out.failed, delivery: out.delivery ?? 'rejected', error: out.failed ? out.text : undefined };
        },
      };

      const internal = world as unknown as {
        account: string;
        deliveryBindings: typeof store;
        single: { isOnline: () => boolean; chat: typeof fakeChat; routes: typeof routes; skips: typeof skips; driver: typeof fakeDriver; dms: Map<string, unknown> };
      };
      internal.account = 'bot_acc_1';
      internal.deliveryBindings = store;
      internal.single = {
        isOnline: () => true,
        chat: fakeChat,
        routes,
        skips,
        driver: fakeDriver,
        queue: { revoke: () => {}, stop: async () => {} },
        mediaCache: { clear: () => {} },
        ambient: { reset: () => {} },
        monitor: { close: () => {} },
        dms: new Map(),
      } as never;
      const bridge = world.getChatDeliveryBridge()!;

      // Case 1: Original trigger recalled while model is thinking -> text sends WITHOUT stale replyTo quote
      const b1 = store.registerBinding({
        account: 'bot_acc_1', conversationKind: 'group', conversationId: '10001',
        requesterUserId: '30001', triggerMsgId: 'orig_msg_1', triggerVersion: 1,
        taskId: 't_rec', requiresAttachment: false, ttlMs: 60_000,
      });
      onDuringThink = () => { store.markMessageRecalled('10001', 'orig_msg_1', 'group'); };
      await bridge.notifyDeliveryReady({ session: 'sess_r5', bindingIds: [b1.bindingId], urgent: true });
      expect(sentCalls.length).toBe(1);
      expect(sentCalls[0].replyTo).toBeUndefined();

      // Case 2: Member leaves group while model is thinking -> ZERO send
      const b2 = store.registerBinding({
        account: 'bot_acc_1', conversationKind: 'group', conversationId: '10001',
        requesterUserId: '30002', triggerMsgId: 'orig_msg_2', triggerVersion: 1,
        taskId: 't_leave', requiresAttachment: false, ttlMs: 60_000,
      });
      onDuringThink = () => { store.freezeMemberBindingsInGroup('10001', '30002'); };
      const leaveRes = await bridge.notifyDeliveryReady({ session: 'sess_r5', bindingIds: [b2.bindingId], urgent: true });
      expect(leaveRes.ok).toBe(false);
      expect(sentCalls.length).toBe(1);

      // Case 3: Account switched while model is thinking -> ZERO send
      const b3 = store.registerBinding({
        account: 'bot_acc_1', conversationKind: 'group', conversationId: '10001',
        requesterUserId: '30003', triggerMsgId: 'orig_msg_3', triggerVersion: 1,
        taskId: 't_acct', requiresAttachment: false, ttlMs: 60_000,
      });
      onDuringThink = () => { internal.account = 'bot_acc_2'; };
      const acctRes = await bridge.notifyDeliveryReady({ session: 'sess_r5', bindingIds: [b3.bindingId], urgent: true });
      expect(acctRes.ok).toBe(false);
      expect(sentCalls.length).toBe(1);
      void capturedTurn;
    } finally {
      store.close();
      await world.stop();
    }
  });

  it('registers async delivery text and media echoes into lane EchoBook/sent so shared-account echoes are not mislabeled as owner', async () => {
    const { QQMoteWorld } = await import('../src/world.ts');
    const { DeliveryBindingsStore } = await import('../src/delivery-bindings.ts');
    const { fakeWorldContext } = await import('cortico/extensions/dry-mount.ts');
    const qqDef = (await import('../src/index.ts')).default;
    const dir = tmpDir('r5-delivery-echo');
    const ctx = fakeWorldContext(qqDef, { scratchDir: dir });
    const world = new QQMoteWorld(ctx);
    const store = new DeliveryBindingsStore(dir);
    try {
      const markedText: Array<{ text: string; msgId?: string }> = [];
      const markedMedia: Array<{ msgId: string; kind: string }> = [];
      const fakeLane = {
        group: '10001',
        sendWindow: () => ({}),
        markDeliveryTextPending: (text: string) => { markedText.push({ text }); },
        recordDeliveryTextConfirmed: (text: string, _sentAt: number, msgId: string) => { markedText.push({ text, msgId }); },
        recordDeliveryMediaConfirmed: (msgId: string, kind: string) => { markedMedia.push({ msgId, kind }); },
      };
      const routes = new Map<string, (provided: string, text: string, cancel?: AbortSignal, s?: unknown, sf?: unknown, atts?: string[]) => Promise<{ delivery?: string; failed?: boolean; text: string }>>();
      const skips = new Map<string, unknown>();
      const tinyPng = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54,
        0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d,
        0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
      ]);
      const fakeChat = {
        proof: () => ({ session: 'sess_echo' }),
        negotiatedCapabilities: ['deferred-delivery', 'attachments', 'room-policy'],
        resolveArtifact: async () => ({ ok: true as const, artifactId: 'art_1', mediaKind: 'image' as const, name: 'a.png', mime: 'image/png', bytes: tinyPng }),
        requestDeliveryTurn: async (req: { turn: string }) => {
          const out = await routes.get(req.turn)!(req.turn, '画好啦！', undefined, undefined, undefined, ['A1']);
          return { ok: !out.failed, delivery: out.delivery ?? 'rejected', error: out.failed ? out.text : undefined };
        },
      };
      const internal = world as unknown as {
        account: string;
        deliveryBindings: typeof store;
        single: Record<string, unknown>;
      };
      internal.account = 'bot_acc_1';
      internal.deliveryBindings = store;
      internal.single = {
        isOnline: () => true,
        chat: fakeChat,
        routes,
        skips,
        groups: { lanes: () => [fakeLane], stop: async () => {} },
        driver: {
          send: async () => ({ kind: 'confirmed' as const, id: 'dlv_txt_1' }),
          sendPrivate: async () => ({ kind: 'confirmed' as const, id: 'pm_1' }),
          sendImage: async () => ({ kind: 'confirmed' as const, id: 'dlv_img_1' }),
          sendMediaUnit: async () => ({ kind: 'confirmed' as const, id: 'dlv_img_1' }),
          stop: () => {},
        },
        queue: { revoke: () => {}, stop: async () => {} },
        mediaCache: { clear: () => {} },
        ambient: { reset: () => {} },
        monitor: { close: () => {} },
        dms: new Map(),
      };
      const b = store.registerBinding({
        account: 'bot_acc_1', conversationKind: 'group', conversationId: '10001',
        requesterUserId: '30001', triggerMsgId: 'orig_echo_1', triggerVersion: 1,
        taskId: 't_echo', requiresAttachment: true, ttlMs: 60_000,
      });
      const res = await world.getChatDeliveryBridge()!.notifyDeliveryReady({
        session: 'sess_echo',
        bindingIds: [b.bindingId],
        urgent: true,
        askConfirmationOnly: false,
      });
      expect(res.ok).toBe(true);
      expect(markedText).toEqual([
        { text: '画好啦！' },
        { text: '画好啦！', msgId: 'dlv_txt_1' },
      ]);
      expect(markedMedia).toEqual([{ msgId: 'dlv_img_1', kind: 'image' }]);
    } finally {
      store.close();
      await world.stop();
    }
  });
});
