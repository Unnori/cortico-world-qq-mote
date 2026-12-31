import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { exportDescribe } from 'cortico/extensions/describe-export.ts';
import { estimateTokens, nullLogger } from 'cortico/core/util.ts';
import { renderWorldEnvPrompt } from 'cortico/core/prefix.ts';
import definition from '../src/index.ts';
import zh from '../src/locales/zh.json' with { type: 'json' };
import en from '../src/locales/en.json' with { type: 'json' };
import { validateLocaleParity } from '../src/locales/i18n-kit.ts';

const dirs: string[] = [];
function context() {
  const scratchDir = mkdtempSync(join(tmpdir(), 'qqmote-'));
  dirs.push(scratchDir);
  return fakeWorldContext(definition, { scratchDir });
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it('constructs offline with no secrets and cannot send without a delivered route', async () => {
  const ctx = context();
  expect(ctx.cfg.enabled).toBe(false);
  const world = definition.create(ctx);
  const tools = world.tools();
  expect(tools.map(t => t.name)).toEqual(['qqmote_reply', 'qqmote_skip', 'qqmote_summary', 'qqmote_search', 'qqmote_targets', 'qqmote_send']);
  const result = await tools[0].handler({ turn: 'made-up', text: 'test' }, { role: 'main', log: nullLogger() });
  expect(result).toMatchObject({ failed: true });
  expect(await tools[1].handler({ turn: 'made-up', reason: 'not for me' }, { role: 'main', log: nullLogger() })).toMatchObject({ failed: true });
  expect(await tools[2].handler({ turn: 'made-up', range: 'today' }, { role: 'main', log: nullLogger() })).toMatchObject({ failed: true });
  expect(await tools[3].handler({ turn: 'made-up', query: '300' }, { role: 'main', log: nullLogger() })).toMatchObject({ failed: true });
  expect(await tools[4].handler({}, { role: 'main', log: nullLogger() })).toMatchObject({ failed: true });
  expect(await tools[5].handler({ target: '10001', text: 'hello' }, { role: 'main', log: nullLogger() })).toMatchObject({ failed: true });
  expect(world.webUi?.().lamps?.[0].state).toBe('offline');
  const env = await renderWorldEnvPrompt(world);
  expect(env.text).toContain('qqmote_reply');
  expect(estimateTokens(env.text)).toBeLessThanOrEqual(200);
  await world.stop();
});

it('keeps a legacy invalid time window editable without hiding the saved ambient list or reporting it active', async () => {
  const ctx = context();
  ctx.cfg.ambient = { ...ctx.cfg.ambient!, hours: '25:00-26:00', enabled: true, groups: '101, 102', cooldownMin: 66 };
  const world = definition.create(ctx);
  try {
    const ui = world.webUi!('zh');
    expect(await ui.invoke!('channels', 'overview', [])).toMatchObject({ ambient: { enabled: false, groups: ['101', '102'] } });
    expect(await ui.invoke!('tuning', 'load', [])).toMatchObject({ cfg: { ambient: {
      enabled: true, hours: '25:00-26:00', cooldownMin: 66, groups: '101, 102',
    } } });
  } finally { await world.stop(); }
});

it('allows zero-group standby with default loopback URL and rejects malformed or non-loopback addresses', () => {
  const ctx = context();
  expect(() => definition.preflight?.(ctx)).not.toThrow();
  ctx.cfg.wsUrl = '';
  expect(() => definition.preflight?.(ctx)).toThrow();
  Object.assign(ctx.cfg, { enabled: true, wsUrl: 'ws://127.0.0.1:12345', groupIds: '123,456' });
  expect(() => definition.preflight?.(ctx)).toThrow();
  ctx.cfg.groupIds = '123';
  expect(() => definition.preflight?.(ctx)).not.toThrow();
  const endpoint = 'ws://127.0.0.1:12345/onebot/v11/ws';
  ctx.cfg.wsUrl = endpoint;
  ctx.cfg.expectedSelfId = 'unknown';
  expect(() => definition.preflight?.(ctx)).toThrow();
  ctx.cfg.expectedSelfId = '5000';
  expect(() => definition.preflight?.(ctx)).not.toThrow();
  for (const url of ['ws://example.test:1234', 'ws://secret@127.0.0.1:12345', 'ws://127.0.0.1:12345/?token=secret',
    `${endpoint}?access_token=private`, `${endpoint}/../ws`, `${endpoint}#token`, 'ws://127.0.0.1:0/onebot/v11/ws',
    'ws://127.0.0.1:65536', 'ws://127.0.0.1:12345/secret', 'ws://127.0.0.1:12345//onebot/v11/ws']) {
    ctx.cfg.wsUrl = url;
    expect(() => definition.preflight?.(ctx)).toThrow();
  }
});

it('keeps descriptions and locale keys aligned without changing the model prompt', async () => {
  const ctx = context();
  const packageDir = join(import.meta.dirname, '..');
  const expected = JSON.parse(readFileSync(join(packageDir, 'describe.json'), 'utf8'));
  expect(await exportDescribe('world', definition, { scratchDir: dirs[0], packageDir })).toEqual(expected);
  const world = definition.create(ctx);
  const schemas = world.tools().map(({ name, description, parameters }) => ({ name, description, parameters }));
  expect(estimateTokens(JSON.stringify(schemas))).toBeLessThanOrEqual(1200);
  expect(expected.prompts[0].content).not.toMatch(/mote_remember|主人/);
  expect(validateLocaleParity(zh, en).ok).toBe(true);
  const dir = join(ctx.dataDir, 'qqmote', 'locales');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ja.json'), '{"label":"テスト","count":"{unknown}"}');
  writeFileSync(join(dir, 'de.json'), '{broken');
  expect(world.webUi!('ja').label).toBe('テスト');
  expect(world.webUi!('ja').storage![0].stat()).toBe('0 messages');
  expect(world.webUi!('de').label).toBe(en.label);
  expect((await renderWorldEnvPrompt(world)).text).toBe(expected.prompts[0].content.trim());
});
