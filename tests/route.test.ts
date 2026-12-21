import { expect, it } from 'vitest';
import type { EventEnvelope } from 'cortico/core/types.ts';
import { nullLogger } from 'cortico/core/util.ts';
import { receipt } from '../src/driver.ts';
import { Route } from '../src/route.ts';
import { replyTool } from '../src/tools.ts';

const target = { account: '700', sender: '123', group: '777', message: '-3', turn: 'w1', expiresAtMs: 30_000 };
const event: EventEnvelope = {
  type: 'qqmote.scene', source: 'qqmote', origin: 'external', contextDelivery: 'deliver', text: 'scene',
  ts: '2026-12-12T10:00:00+08:00', run: 'run1', cursor: 5, meta: { scene: { v: 1, wakeId: target.turn } },
};

it.each(['archived', 'delivered'] as const)('binds both notices in either order (%s first), then consumes once', first => {
  const route = new Route(target);
  route.observe(event, first);
  expect(route.claim('w1', 100)).toBeUndefined();
  route.observe(event, first === 'archived' ? 'delivered' : 'archived');
  expect(route.claim('other', 100)).toBeUndefined();
  expect(route.claim('w1', 100)).toEqual(target);
  expect(route.claim('w1', 100)).toBeUndefined();
  route.beginHandoff();
  expect(route.canRelease()).toBe(false);
  route.end();
  expect(route.canRelease()).toBe(false);
  route.beginHandoff();
  expect(route.canRelease()).toBe(true);
});

it('rejects mismatched, archived-only, expired, revoked and ended routes', () => {
  for (const diff of [{ run: 'old' }, { cursor: 6 }, { source: 'unknown' }, { contextDelivery: 'archive-only' },
    { meta: { scene: { v: 1, wakeId: 'old' } } }] satisfies Partial<EventEnvelope>[]) {
    const route = new Route(target);
    route.observe(event, 'archived');
    expect(route.observe({ ...event, ...diff }, 'delivered')).toBe(false);
    expect(route.claim('w1', 1)).toBeUndefined();
  }
  for (const action of ['revoke', 'end', 'expire']) {
    const route = new Route(target);
    route.observe(event, 'archived');
    route.observe(event, 'delivered');
    if (action === 'revoke') route.revoke();
    if (action === 'end') route.end();
    expect(route.claim('w1', action === 'expire' ? target.expiresAtMs : 1)).toBeUndefined();
  }
});

it('only queued archives can be withdrawn; duplicate delivery and late revocation close the route', () => {
  const queued = new Route(target);
  queued.observe(event, 'archived');
  expect(queued.pendingCursor()).toBe(event.cursor);
  queued.revoke();
  expect(queued.observe(event, 'delivered')).toBe(false);
  expect(queued.claim(target.turn, 1)).toBeUndefined();

  const delivered = new Route(target);
  delivered.observe(event, 'archived');
  delivered.observe(event, 'delivered');
  expect(delivered.pendingCursor()).toBeUndefined();
  expect(delivered.observe(event, 'delivered')).toBe(false);
  expect(delivered.claim(target.turn, 1)).toBeUndefined();
  delivered.end();
  delivered.beginHandoff();
  expect(delivered.canRelease()).toBe(false);
});

it('does not pass target overrides, raw segments, credentials or cancelled work to the transport', async () => {
  const tool = replyTool(async () => { throw new Error('Unexpected send'); });
  const ctx = { role: 'main', log: nullLogger() };
  for (const args of [{ text: 'ok', group_id: 999 }, { text: 'ok', reply: 10 }, { text: 'ok', sticker: 'id' },
    { text: ' [CQ:at,qq=123]' }, { text: 'https://example.test/' }, { text: 'Bearer fake' },
    { text: ' ' }, { text: '猫'.repeat(501) }, { text: [{ type: 'image' }] },
    { text: '<think>hidden</think>answer' }, { text: 'unfinished <analysis>' },
    { text: 'GenerationError: upstream failed' }, { text: '{"error":{"code":503}}' },
    { text: '{"api_key":"not for display"}' }, { text: 'CORTICO_QQMOTE_TOKEN=private' }]) {
    expect(await tool.handler({ turn: 'w1', ...args }, ctx)).toMatchObject({ failed: true });
  }
  expect(await tool.handler({ turn: 'w1', text: 'ok' }, { ...ctx, signal: AbortSignal.abort() })).toMatchObject({ failed: true });
});

it('distinguishes confirmation from acceptance, contradictory responses, missing IDs and rejection', () => {
  const ok = { status: 'ok', retcode: 0, data: { message_id: -25 } };
  expect(receipt(ok)).toEqual({ kind: 'confirmed', id: '-25' });
  expect(receipt({ status: 'failed', retcode: 100 })).toEqual({ kind: 'rejected' });
  for (const frame of [undefined, { ...ok, status: 'async' }, { ...ok, status: 'failed' },
    { ...ok, status: 'failed', retcode: 100 }, { ...ok, status: 'async', retcode: 1 },
    { ...ok, data: {} }, { ...ok, retcode: 42 }, { ...ok, data: { message_id: 0 } }]) {
    expect(receipt(frame)).toEqual({ kind: 'unknown' });
  }
});
