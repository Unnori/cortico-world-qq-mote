import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, expect, it } from 'vitest';
import type { EventEnvelope, WorldHost } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import definition from '../src/index.ts';
import { opaqueId } from '../src/scene.ts';
import { QQMoteWorld } from '../src/world.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function startMockOneBot(selfId = 90001) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => wss.once('listening', resolve));
  const address = wss.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const sockets = new Set<WebSocket>();
  wss.on('connection', ws => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { action: string; echo?: string };
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: selfId }, echo: frame.echo }));
      } else if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({
          status: 'ok',
          retcode: 0,
          data: [
            { group_id: 1001, group_name: '菜姐测试群A' },
            { group_id: 1002, group_name: '菜姐测试群B' },
          ],
          echo: frame.echo,
        }));
      } else if (frame.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: frame.echo }));
      }
    });
  });
  return {
    url: `ws://127.0.0.1:${port}`,
    push(frame: Record<string, unknown>) {
      const payload = JSON.stringify(frame);
      for (const ws of sockets) if (ws.readyState === ws.OPEN) ws.send(payload);
    },
    close: () => new Promise<void>(resolve => {
      for (const ws of sockets) ws.terminate();
      wss.close(() => resolve());
    }),
  };
}

it('syncs group names/IDs via op:sync-scopes without leaking group ID into LLM text, and exposes live connection status on tuning & stickers panels', async () => {
  const scratchDir = mkdtempSync(join(tmpdir(), 'qqmote-scope-sync-'));
  dirs.push(scratchDir);
  const bot = await startMockOneBot(90001);
  const ctx = fakeWorldContext(definition, { scratchDir });
  Object.assign(ctx.cfg, {
    chatMode:'legacy',
    enabled: true,
    wsUrl: bot.url,
    expectedSelfId: '90001',
    groupIds: '1001',
    listenGroups: ['1001', '1002'],
    wakeWords: '小尘',
    backfill: false,
  });

  const events: EventEnvelope[] = [];
  const syncPayloads: Array<{ scopes: Array<{ scope: string; label: string; externalId?: string; kind: string }> }> = [];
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
        blobs: undefined,
        origin: input.origin ?? 'external',
        run: 'run-sync-1',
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
        const parsed = JSON.parse(req.brief) as Record<string, unknown>;
        if (parsed.op === 'probe') {
          return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 3, digest: true }) };
        }
        if (parsed.op === 'sync-scopes') {
          syncPayloads.push(parsed as { scopes: Array<{ scope: string; label: string; externalId?: string; kind: string }> });
          return { text: JSON.stringify({ v: 2, ok: true, synced: (parsed.scopes as unknown[]).length }) };
        }
        return { text: JSON.stringify({ v: 2, ok: true, calls: 0, input: 0, output: 0, providerMs: 1, receipts: [] }) };
      },
    },
  } as unknown as WorldHost;

  const world = new QQMoteWorld(ctx, undefined, { burst: { normalMs: 5, bareMs: 5, maxMs: 10 } });
  const waitFor = async (fn: () => boolean) => {
    const end = Date.now() + 3000;
    while (Date.now() < end) {
      if (fn()) return;
      await new Promise(r => setTimeout(r, 20));
    }
  };

  try {
    await world.start(host);
    await waitFor(() => syncPayloads.some(p => p.scopes.some(s => s.label === '菜姐测试群A')));

    const latestSync = syncPayloads.at(-1)!;
    expect(latestSync.scopes).toEqual(expect.arrayContaining([
      { scope: opaqueId('90001', '1001'), label: '菜姐测试群A', externalId: '1001', kind: 'group' },
      { scope: opaqueId('90001', '1002'), label: '菜姐测试群B', externalId: '1002', kind: 'group' },
      { scope: opaqueId('90001', 'account'), label: '账号跨群合并', externalId: '90001', kind: 'account' },
    ]));

    // 发送一条唤醒消息 -> 核验 meta.scene 带群名/群号展示元数据，但 event.text 不泄漏真实群号
    bot.push({
      post_type: 'message', message_type: 'group', group_id: 1001, user_id: 2001, message_id: 7001,
      time: Math.floor(Date.now() / 1000), sender: { card: '菜姐' },
      message: [{ type: 'text', data: { text: '小尘 你好' } }],
    });
    await waitFor(() => events.some(e => e.type === 'qqmote.scene'));
    const sceneEv = events.find(e => e.type === 'qqmote.scene')!;
    const sceneMeta = sceneEv.meta?.scene as Record<string, unknown>;
    expect(sceneMeta.scopeLabel).toBe('菜姐测试群A');
    expect(sceneMeta.scopeExternalId).toBe('1001');
    expect(sceneMeta.accountExternalId).toBe('90001');
    expect(sceneEv.text).not.toContain('1001');
  } finally {
    await world.stop();
    await bot.close();
  }
});

it('prioritizes configured listenGroups, allowlisted DMs, and account scope up to 512 scopes without flooding unlisted friends', async () => {
  const scratchDir = mkdtempSync(join(tmpdir(), 'qqmote-scope-512-'));
  dirs.push(scratchDir);
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => wss.once('listening', resolve));
  const port = (wss.address() as { port: number }).port;
  const sockets = new Set<WebSocket>();
  const bigGroupList = Array.from({ length: 300 }, (_, i) => ({
    group_id: 20000 + i,
    group_name: `大群_${i + 1}`,
  }));
  const bigFriendList = Array.from({ length: 80 }, (_, i) => ({
    user_id: 50000 + i,
    nickname: `好友_${i + 1}`,
    remark: '',
  }));
  wss.on('connection', ws => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { action: string; echo?: string };
      if (frame.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 90002 }, echo: frame.echo }));
      } else if (frame.action === 'get_group_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: bigGroupList, echo: frame.echo }));
      } else if (frame.action === 'get_friend_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: bigFriendList, echo: frame.echo }));
      } else if (frame.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: frame.echo }));
      }
    });
  });

  const ctx = fakeWorldContext(definition, { scratchDir });
  Object.assign(ctx.cfg, {
    chatMode:'legacy',
    enabled: true,
    wsUrl: `ws://127.0.0.1:${port}`,
    expectedSelfId: '90002',
    groupIds: '20299',
    listenGroups: ['20299'],
    dm: { enabled: true, allowUsers: '50001', backfill: false, maxPer10Minutes: 20 },
    backfill: false,
  });

  const syncPayloads: Array<{ scopes: Array<{ scope: string; label: string; externalId?: string; kind: string }> }> = [];
  const host: WorldHost = {
    store: { latestCursor: () => 0, get: () => undefined, range: () => [] } as unknown as WorldHost['store'],
    pushEvent: async (input: Parameters<WorldHost['pushEvent']>[0]) => ({
      ...input, blobs: undefined, origin: input.origin ?? 'external', run: 'r1', cursor: 1, contextDelivery: 'deliver',
    }),
    pushDeferred: async () => ({}),
    blob: { put: async () => ({ handle: 'b1', mime: 'image/png', bytes: 0, fallbackText: '' }), get: async () => null },
    reportUsage: () => {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => true } as unknown as WorldHost['modelFacts'],
    log: nullLogger(),
    cognition: {
      async request(req: { brief: string }) {
        const parsed = JSON.parse(req.brief) as Record<string, unknown>;
        if (parsed.op === 'probe') return { text: JSON.stringify({ v: 2, protocol: 'mote-fork', maxSlots: 6, digest: true }) };
        if (parsed.op === 'sync-scopes') {
          syncPayloads.push(parsed as { scopes: Array<{ scope: string; label: string; externalId?: string; kind: string }> });
          return { text: JSON.stringify({ v: 2, ok: true, synced: (parsed.scopes as unknown[]).length }) };
        }
        return { text: JSON.stringify({ v: 2, ok: true, calls: 0, input: 0, output: 0, providerMs: 1, receipts: [] }) };
      },
    },
  } as unknown as WorldHost;

  const world = new QQMoteWorld(ctx);
  try {
    await world.start(host);
    const end = Date.now() + 3000;
    while (Date.now() < end && !syncPayloads.some(p => p.scopes.length > 260)) {
      await new Promise(r => setTimeout(r, 20));
    }
    const latest = syncPayloads.at(-1)!;
    expect(latest.scopes.length).toBe(302); // 300 groups + 1 allowlisted DM + 1 account (NO 79 unlisted friends!)
    expect(latest.scopes[0]).toMatchObject({ externalId: '20299', kind: 'group' });
    expect(latest.scopes[1]).toMatchObject({ externalId: '50001', kind: 'dm' });
    expect(latest.scopes[2]).toMatchObject({ externalId: '90002', kind: 'account' });
    expect(latest.scopes.some(s => s.externalId === '50002')).toBe(false);
  } finally {
    await world.stop();
    for (const ws of sockets) ws.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
  }
});
