/**
 * L01–L03 真实构建产物浏览器实测：
 * - 通过本地隔离 HTTP 服务器（127.0.0.1:0）直接加载 `cortico-bot-mote/dist/webui-*.js` 与 `*.css` 真实构建产物；
 * - 启动本机真实无头 Chrome（CDP WebSocket 控制），在真实 DOM 中执行：
 *   1. 零 console/pageerror 挂载「工具」页签；
 *   2. 搜索过滤显示；
 *   3. 搜索过滤下点击「一键启用只读工具」（必须点亮全部可用只读、不碰 ACT、不碰灰置项）；
 *   4. 清空搜索后点击单工具开关点亮 `synth_draw` -> 真实 OneBot 消息触发模型回合，核对 `req.tools` 真实包含 `synth_draw`；
 *   5. 再次点击关闭（撤销）`synth_draw` -> 第二条消息核对 `req.tools` 真实移除 `synth_draw`；
 *   6. 切换「允许旁听时自主使用工具」开关；
 *   7. 注入写盘失败 -> 点击开关 -> 页面可见错误提示且开关 `aria-checked` 回滚；
 *   8. 恢复写盘 -> 点击「刷新」并执行真实 `Page.reload` 核对状态持久化。
 * - 零私有词、零正式目录依赖。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Core } from 'cortico/core/core.ts';
import type { Generation, ResponseClient } from 'cortico/core/generation.ts';
import { unknownMeters } from 'cortico/core/generation.ts';
import type { World } from 'cortico/core/types.ts';
import { fakeLoadedConfig, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { registerProviderModules } from 'cortico/providers/registry.ts';
import botDef from '../../cortico-bot-mote/index.ts';
import type { MotePersona } from '../../cortico-bot-mote/persona/persona.ts';
import qqDef from '../src/index.ts';
import { QQMoteWorld } from '../src/world.ts';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const BROWSER_BIN = CHROME_CANDIDATES.find(p => existsSync(p));

const dirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
  for (const d of dirs.splice(0)) {
    try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore locked Chrome temp */ }
  }
});

function tmpDir(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `mote-l1-chrome-${label}-`));
  dirs.push(d);
  return d;
}

function makeFakeGen(provId: string, text: string): Generation {
  return {
    response: {
      id: `resp_${Math.random().toString(36).slice(2, 8)}`,
      status: 'completed' as const,
      output: [{
        type: 'function_call' as const,
        id: `c_${Math.random().toString(36).slice(2, 6)}`,
        call_id: `c_${Math.random().toString(36).slice(2, 6)}`,
        name: 'qqmote_reply',
        arguments: JSON.stringify({ text }),
        status: 'completed' as const,
      }],
    },
    origin: { instance: 'test', module: provId, model: 'fake', compatibilityDomain: 'fake' },
    attempts: [{
      id: 'a1', generationId: 'g1', ordinal: 1,
      origin: { instance: 'test', module: provId, model: 'fake', compatibilityDomain: 'fake' },
      startedAt: new Date().toISOString(), elapsedMs: 2, requestId: null, responseId: 'r1',
      outcome: 'completed' as const, status: 200, serviceTier: null, purpose: 'turn' as const,
      meters: unknownMeters(), charges: [],
    }],
  } as unknown as Generation;
}

async function startOneBot(selfId = 91001) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(r => wss.once('listening', r));
  const port = (wss.address() as { port: number }).port;
  let seq = 100;
  const sockets = new Set<WebSocket>();
  const sent: Array<{ group: string; text: string }> = [];
  wss.on('connection', ws => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', raw => {
      const f = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo?: string };
      if (f.action === 'get_login_info') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: selfId }, echo: f.echo }));
      } else if (f.action === 'get_group_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [{ group_id: 10001, group_name: 'GroupA' }], echo: f.echo }));
      } else if (f.action === 'get_friend_list') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: [], echo: f.echo }));
      } else if (f.action === 'get_group_msg_history') {
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { messages: [] }, echo: f.echo }));
      } else if (f.action === 'send_group_msg') {
        sent.push({ group: String(f.params.group_id), text: JSON.stringify(f.params.message) });
        ws.send(JSON.stringify({ status: 'ok', retcode: 0, data: { message_id: ++seq }, echo: f.echo }));
      }
    });
  });
  return {
    url: `ws://127.0.0.1:${port}`,
    selfId,
    sent,
    pushGroupMsg(msgId: number, text: string) {
      const frame = JSON.stringify({
        time: Math.floor(Date.now() / 1000),
        self_id: selfId,
        post_type: 'message',
        message_type: 'group',
        sub_type: 'normal',
        message_id: msgId,
        group_id: 10001,
        user_id: 30001,
        sender: { user_id: 30001, nickname: 'Tester', role: 'member' },
        message: [{ type: 'at', data: { qq: String(selfId) } }, { type: 'text', data: { text: ` ${text}` } }],
        raw_message: text,
      });
      for (const ws of sockets) if (ws.readyState === ws.OPEN) ws.send(frame);
    },
    close: () => new Promise<void>(r => { for (const ws of sockets) ws.terminate(); wss.close(() => r()); }),
  };
}

class CdpClient {
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  public readonly errors: string[] = [];
  constructor(private readonly ws: WebSocket) {
    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString()) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown> };
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = (msg.params?.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined);
        this.errors.push(d?.exception?.description ?? d?.text ?? 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const args = (msg.params.args as Array<{ value?: unknown; description?: string }> | undefined) ?? [];
        this.errors.push(args.map(a => String(a.value ?? a.description ?? '')).join(' '));
      }
    });
  }
  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{ result: { value?: T; type?: string; description?: string }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result.value as T;
  }
  close() { this.ws.close(); }
}

async function launchChrome(profileDir: string): Promise<{ proc: ChildProcess; wsUrl: string }> {
  const proc = spawn(BROWSER_BIN!, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsUrl = await new Promise<string>((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome CDP start timeout. stderr=${stderr}`)), 15_000);
    proc.stderr?.on('data', chunk => {
      stderr += chunk.toString();
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}). stderr=${stderr}`));
    });
  });
  return { proc, wsUrl };
}

describe('L01–L03: Real headless Chrome loads built WebUI dist bundle and drives model req.tools', () => {
  it.skipIf(!BROWSER_BIN)('mounts real dist/webui-*.js+css, filters, batch enables read-only, toggles ACT into/out of req.tools, ambient toggle, write-fail rollback, and page reload', async () => {
    const botRoot = resolve(import.meta.dirname, '..', '..', 'cortico-bot-mote');
    const botPkg = JSON.parse(readFileSync(join(botRoot, 'package.json'), 'utf8')) as {
      cortico: { webUiClient: string; webUiStyle: string };
    };
    const jsPath = join(botRoot, botPkg.cortico.webUiClient);
    const cssPath = join(botRoot, botPkg.cortico.webUiStyle);
    expect(existsSync(jsPath)).toBe(true);
    expect(existsSync(cssPath)).toBe(true);

    const bot = await startOneBot(91001);
    cleanups.push(() => bot.close());

    const scratchDir = tmpDir('stack');
    const reqLog: Array<{ input: string; tools: string[] }> = [];
    const provId = `fake_chrome_${Date.now()}`;
    const fakeClient: ResponseClient = {
      respond: async (req) => {
        const tools = (req.tools ?? []).map(t => ('name' in t ? String(t.name) : ''));
        const input = JSON.stringify(req.input ?? []);
        reqLog.push({ input, tools });
        if (input.includes('检查工具一')) return makeFakeGen(provId, 'REPLY_CHECK_1');
        if (input.includes('检查工具二')) return makeFakeGen(provId, 'REPLY_CHECK_2');
        return makeFakeGen(provId, 'OK');
      },
    };
    registerProviderModules([{ id: provId, title: 'FakeChrome', serviceTiers: [], reasoningTiers: [], create: () => ({ client: fakeClient }) }]);

    const synthWorld: World = {
      id: 'synth',
      async start() {},
      async stop() {},
      envPromptVars: () => ({}),
      tools: () => [
        { name: 'alpha_read', description: 'Read alpha info.', tags: ['read'], parameters: { type: 'object', properties: {} }, handler: async () => ({ text: 'a' }) },
        { name: 'beta_read', description: 'Read beta info.', tags: ['read'], parameters: { type: 'object', properties: {} }, handler: async () => ({ text: 'b' }) },
        { name: 'synth_draw', description: 'Draw a picture synchronously.', tags: ['act'], parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] }, handler: async () => ({ text: 'drawn' }) },
        { name: 'synth_job_status', description: 'Query job status across sessions.', tags: ['read'], parameters: { type: 'object', properties: { job_id: { type: 'string' } } }, handler: async () => ({ text: 'st' }) },
      ],
    };

    const cfg = botDef.defaults();
    cfg.logging.stdout = 'error';
    cfg.activeProvider = 'test';
    cfg.providers = { test: { kind: provId, baseUrl: 'http://127.0.0.1:1', spec: { model: 'fake', thinking: false } } };
    cfg.mote.sceneSources = ['qqmote'];
    cfg.mote.warmSlot = false;
    const qqCtx = fakeWorldContext(qqDef, { scratchDir });
    Object.assign(qqCtx.cfg, {
      enabled: true, wsUrl: bot.url, chatMode: 'isolated', expectedSelfId: String(bot.selfId),
      groupIds: '10001', listenGroups: ['10001'], backfill: false, dedicatedLogin: true,
      limits: { ...qqCtx.cfg.limits, minIntervalSec: 0, repeatSec: 0, pauseAfterError: false, maxGlobalPer5Sec: 20, maxPer180Sec: 20, maxGroupPer10Minutes: 30, maxSendsPer5Minutes: 30 },
      split: { ...qqCtx.cfg.split, enabled: false },
    });
    const qqWorld = new QQMoteWorld(qqCtx, undefined, { burst: { normalMs: 5, bareMs: 10, maxMs: 25 }, reconnectBaseMs: 50, reconnectMaxMs: 100 });
    const loaded = { ...fakeLoadedConfig(cfg, { scratchDir, packageDir: botRoot }), config: cfg };
    const parts = botDef.build(loaded, [qqWorld, synthWorld]);
    const core = new Core(loaded, { worlds: [qqWorld, synthWorld], persona: parts.persona, llm: parts.llm });
    await parts.onStart?.({ core, loaded, port: null });
    await core.start();
    cleanups.push(async () => { await core.stop(); await parts.onStop?.(); });

    await vi.waitFor(() => {
      expect(qqWorld.webUi('zh').lamps?.[0]?.state).toBe('online');
    }, { timeout: 6000 });

    const persona = parts.persona as MotePersona;
    const inv = persona.webUi!('zh').invoke!;

    // Inject controllable write failure hook into the live ToolsRegistry for rollback test
    let failWrites = false;
    const regInternal = (persona as unknown as { toolsRegistry: { opts: { writeSettingsFile?: (f: string, c: string) => void } } }).toolsRegistry;
    const origWrite = regInternal.opts.writeSettingsFile;
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    regInternal.opts.writeSettingsFile = (filePath: string, content: string) => {
      if (failWrites) throw new Error('injected_disk_full');
      if (origWrite) { origWrite(filePath, content); return; }
      fsMod.mkdirSync(pathMod.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fsMod.writeFileSync(tmp, content, 'utf8');
      fsMod.renameSync(tmp, filePath);
    };

    // Start local HTTP host serving the REAL built bundle + forwarding RPC to real persona.webUi().invoke
    const jsBytes = readFileSync(jsPath);
    const cssBytes = readFileSync(cssPath);
    const html = `<!doctype html>
<html lang="zh">
<head>
  <meta charset="utf-8" />
  <title>Mote L1 Built Bundle Test</title>
  <link rel="stylesheet" href="/dist/webui.css" />
</head>
<body>
  <div id="app"></div>
  <div id="toasts"></div>
  <script type="module">
    import bundle from '/dist/webui.js';
    const root = document.getElementById('app');
    const toasts = document.getElementById('toasts');
    const mem = new Map();
    const ui = {
      h(tag, cls, text) {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text !== undefined) el.textContent = text;
        return el;
      },
      toast(msg, tone) {
        const div = document.createElement('div');
        div.className = 'test-toast ' + (tone || 'ok');
        div.textContent = msg;
        toasts.append(div);
      },
    };
    const ctx = {
      root,
      ui,
      language: 'zh',
      signal: new AbortController().signal,
      memo: {
        get: (k, d) => mem.has(k) ? mem.get(k) : d,
        set: (k, v) => mem.set(k, v),
      },
      async invoke(method, args) {
        const r = await fetch('/api/tools/' + encodeURIComponent(method), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ args: args || [] }),
        });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return await r.json();
      },
    };
    await bundle.panels.tools.mount(ctx);
    window.__MOTE_TOOLS_MOUNTED__ = true;
  </script>
</body>
</html>`;

    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      if (url.pathname === '/dist/webui.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(jsBytes);
        return;
      }
      if (url.pathname === '/dist/webui.css') {
        res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
        res.end(cssBytes);
        return;
      }
      if (url.pathname.startsWith('/api/tools/') && req.method === 'POST') {
        const method = decodeURIComponent(url.pathname.slice('/api/tools/'.length));
        const chunks: Buffer[] = [];
        req.on('data', c => chunks.push(c));
        req.on('end', async () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { args?: unknown[] };
            const out = await inv('tools', method, body.args ?? []);
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(out));
          } catch (err) {
            res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
          }
        });
        return;
      }
      res.writeHead(404); res.end('not found');
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise<void>(r => server.close(() => r())));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}/`;

    // Launch real headless Chrome & attach CDP to a page target
    const profileDir = tmpDir('profile');
    const chrome = await launchChrome(profileDir);
    // Wait for Chrome exit cleanly before removing profile dir on Windows
    cleanups.push(async () => {
      try {
        chrome.proc.kill('SIGKILL');
        await new Promise<void>(r => {
          if (chrome.proc.exitCode !== null) return r();
          const t = setTimeout(r, 2000);
          chrome.proc.once('exit', () => { clearTimeout(t); r(); });
        });
      } catch { /* ignore */ }
    });

    const cdpPort = new URL(chrome.wsUrl).port;
    const targetsRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
    const targets = await targetsRes.json() as Array<{ type: string; webSocketDebuggerUrl: string }>;
    const pageTarget = targets.find(t => t.type === 'page')!;
    expect(pageTarget?.webSocketDebuggerUrl).toBeTruthy();

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise<void>((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    const cdp = new CdpClient(ws);
    cleanups.push(() => cdp.close());
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // 1. Navigate to host serving REAL dist bundle
    await cdp.send('Page.navigate', { url: baseUrl });
    await vi.waitFor(async () => {
      const ok = await cdp.eval<boolean>('Boolean(window.__MOTE_TOOLS_MOUNTED__)');
      expect(ok).toBe(true);
    }, { timeout: 10_000 });

    const initChip = await cdp.eval<string>(`document.querySelector('.un-mote-count-chip')?.textContent || ''`);
    expect(initChip).toMatch(/0\s*\/\s*(?:可选\s*)?3/); // alpha_read, beta_read, synth_draw selectable; synth_job_status greyed

    // 2. Search filters display to alpha_read only
    await cdp.eval(`(() => {
      const inp = document.querySelector('input[type="search"]');
      inp.value = 'alpha_read';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const filteredCount = await cdp.eval<number>(`document.querySelectorAll('.un-mote-tool-row').length`);
    expect(filteredCount).toBe(1);

    // 3. Click "一键启用只读工具" WHILE search filter is active -> enables BOTH alpha_read AND beta_read, NOT synth_draw, NOT synth_job_status
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('一键启用只读工具'));
      btn.click();
    })()`);
    await vi.waitFor(async () => {
      const chip = await cdp.eval<string>(`document.querySelector('.un-mote-count-chip')?.textContent || ''`);
      expect(chip).toMatch(/2\s*\/\s*(?:可选\s*)?3/);
    }, { timeout: 5000 });

    // Clear search & verify greyed synth_job_status is disabled while synth_draw is OFF
    await cdp.eval(`(() => {
      const inp = document.querySelector('input[type="search"]');
      inp.value = '';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const states = await cdp.eval<Record<string, { checked: string | null; disabled: boolean }>>(`(() => {
      const out = {};
      for (const sw of document.querySelectorAll('.un-mote-tool-switch')) {
        out[sw.getAttribute('aria-label') || ''] = { checked: sw.getAttribute('aria-checked'), disabled: sw.disabled };
      }
      return out;
    })()`);
    expect(Object.entries(states).find(([k]) => k.includes('alpha_read'))?.[1].checked).toBe('true');
    expect(Object.entries(states).find(([k]) => k.includes('beta_read'))?.[1].checked).toBe('true');
    expect(Object.entries(states).find(([k]) => k.includes('synth_draw'))?.[1].checked).toBe('false');
    expect(Object.entries(states).find(([k]) => k.includes('synth_job_status'))?.[1].disabled).toBe(true);

    // 4. Click synth_draw switch ON in REAL Chrome DOM -> verify REAL model req.tools includes synth_draw!
    await cdp.eval(`(() => {
      const sw = [...document.querySelectorAll('.un-mote-tool-switch')].find(b => (b.getAttribute('aria-label') || '').includes('synth_draw'));
      sw.click();
    })()`);
    await vi.waitFor(async () => {
      const chip = await cdp.eval<string>(`document.querySelector('.un-mote-count-chip')?.textContent || ''`);
      expect(chip).toMatch(/3\s*\/\s*(?:可选\s*)?3/);
    }, { timeout: 5000 });

    bot.pushGroupMsg(101, '检查工具一');
    await vi.waitFor(() => {
      expect(reqLog.some(r => r.input.includes('检查工具一'))).toBe(true);
    }, { timeout: 6000 });
    const req1 = reqLog.find(r => r.input.includes('检查工具一'))!;
    expect(req1.tools).toContain('synth_draw');
    expect(req1.tools).toContain('alpha_read');
    expect(req1.tools).toContain('beta_read');
    expect(req1.tools).not.toContain('synth_job_status');

    // 5. Click synth_draw switch OFF (revoke) -> verify REAL model req.tools removes synth_draw!
    await cdp.eval(`(() => {
      const sw = [...document.querySelectorAll('.un-mote-tool-switch')].find(b => (b.getAttribute('aria-label') || '').includes('synth_draw'));
      sw.click();
    })()`);
    await vi.waitFor(async () => {
      const chip = await cdp.eval<string>(`document.querySelector('.un-mote-count-chip')?.textContent || ''`);
      expect(chip).toMatch(/2\s*\/\s*(?:可选\s*)?3/);
    }, { timeout: 5000 });

    bot.pushGroupMsg(102, '检查工具二');
    await vi.waitFor(() => {
      expect(reqLog.some(r => r.input.includes('检查工具二'))).toBe(true);
    }, { timeout: 6000 });
    const req2 = reqLog.find(r => r.input.includes('检查工具二'))!;
    expect(req2.tools).not.toContain('synth_draw');

    // 6. Toggle ambient switch ON
    await cdp.eval(`(() => {
      const cb = document.querySelector('.un-mote-ambient-toggle input[type="checkbox"]');
      cb.click();
    })()`);
    await vi.waitFor(async () => {
      const checked = await cdp.eval<boolean>(`document.querySelector('.un-mote-ambient-toggle input[type="checkbox"]')?.checked === true`);
      expect(checked).toBe(true);
    }, { timeout: 5000 });

    // 7. Inject write failure -> click synth_draw -> toast shows error AND switch rolls back to false
    failWrites = true;
    await cdp.eval(`(() => {
      const sw = [...document.querySelectorAll('.un-mote-tool-switch')].find(b => (b.getAttribute('aria-label') || '').includes('synth_draw'));
      sw.click();
    })()`);
    await vi.waitFor(async () => {
      const txt = await cdp.eval<string>(`document.getElementById('toasts')?.textContent || ''`);
      expect(txt).toMatch(/保存失败|injected_disk_full/);
    }, { timeout: 5000 });
    const rolledBack = await cdp.eval<string>(`[...document.querySelectorAll('.un-mote-tool-switch')].find(b => (b.getAttribute('aria-label') || '').includes('synth_draw'))?.getAttribute('aria-checked')`);
    expect(rolledBack).toBe('false');
    failWrites = false;

    // 8. Real Refresh button & real Page.reload keep persisted state
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('刷新'));
      btn.click();
    })()`);
    await cdp.send('Page.reload');
    await vi.waitFor(async () => {
      const ok = await cdp.eval<boolean>('Boolean(window.__MOTE_TOOLS_MOUNTED__)');
      expect(ok).toBe(true);
    }, { timeout: 10_000 });
    const reloadedChip = await cdp.eval<string>(`document.querySelector('.un-mote-count-chip')?.textContent || ''`);
    const reloadedAmbient = await cdp.eval<boolean>(`document.querySelector('.un-mote-ambient-toggle input[type="checkbox"]')?.checked === true`);
    expect(reloadedChip).toMatch(/2\s*\/\s*(?:可选\s*)?3/);
    expect(reloadedAmbient).toBe(true);

    // Zero runtime/console errors in built WebUI bundle
    expect(cdp.errors).toEqual([]);
  }, 45_000);
});
