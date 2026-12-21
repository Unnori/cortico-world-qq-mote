import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { get as httpsGet } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { redact } from './normalize.ts';
import type { SignatureConfig, SignatureSeparator } from './config.ts';

const MAX_SIGNATURE_CHARS = 48;
const REMOTE_TIMEOUT_MS = 1500;
const REMOTE_MAX_BYTES = 4096;

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const PRIVATE_V4 = new BlockList();
PRIVATE_V4.addSubnet('0.0.0.0', 8, 'ipv4');
PRIVATE_V4.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE_V4.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE_V4.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE_V4.addSubnet('169.254.0.0', 16, 'ipv4');
PRIVATE_V4.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE_V4.addSubnet('192.0.0.0', 24, 'ipv4');
PRIVATE_V4.addSubnet('192.0.2.0', 24, 'ipv4');
PRIVATE_V4.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE_V4.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE_V4.addSubnet('198.51.100.0', 24, 'ipv4');
PRIVATE_V4.addSubnet('203.0.113.0', 24, 'ipv4');
PRIVATE_V4.addSubnet('224.0.0.0', 4, 'ipv4');
PRIVATE_V4.addSubnet('240.0.0.0', 4, 'ipv4');

const PRIVATE_V6 = new BlockList();
PRIVATE_V6.addSubnet('0000::', 3, 'ipv6');
PRIVATE_V6.addSubnet('4000::', 2, 'ipv6');
PRIVATE_V6.addSubnet('8000::', 1, 'ipv6');
PRIVATE_V6.addSubnet('2001::', 32, 'ipv6');
PRIVATE_V6.addSubnet('2001:2::', 48, 'ipv6');
PRIVATE_V6.addSubnet('2001:10::', 28, 'ipv6');
PRIVATE_V6.addSubnet('2001:20::', 28, 'ipv6');
PRIVATE_V6.addSubnet('2001:db8::', 32, 'ipv6');
PRIVATE_V6.addSubnet('2002::', 16, 'ipv6');

export type SignatureLookup = (hostname: string, options: { all: true }) => Promise<LookupAddress[]>;

function stripBracketsAndZone(host: string): string {
  const unbracketed = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const pct = unbracketed.indexOf('%');
  return pct >= 0 ? unbracketed.slice(0, pct) : unbracketed;
}

function isExplicitLoopback(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

export function isPublicAddress(rawAddress: string): boolean {
  const addr = stripBracketsAndZone(rawAddress.trim());
  const family = isIP(addr);
  if (family === 4) return !PRIVATE_V4.check(addr, 'ipv4');
  if (family === 6) return !PRIVATE_V6.check(addr, 'ipv6');
  return false;
}

export function isAllowedRemoteSignatureUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (!URL.canParse(trimmed)) return false;
  const u = new URL(trimmed);
  if (u.username || u.password) return false;
  if (isExplicitLoopback(u.hostname)) {
    return u.protocol === 'http:' || u.protocol === 'https:';
  }
  if (u.protocol !== 'https:') return false;
  if (u.port && u.port !== '443') return false;
  const bareHost = stripBracketsAndZone(u.hostname);
  if (isIP(bareHost)) return isPublicAddress(bareHost);
  return bareHost.length > 0;
}

/** 校验独立低价视觉接口根地址：仅允许公网 HTTPS 或本机显式回环（用于本地 Ollama/vLLM），禁凭据与私网 SSRF。 */
export function isAllowedVisionApiUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (!URL.canParse(trimmed)) return false;
  const u = new URL(trimmed);
  if (u.username || u.password) return false;
  if (isExplicitLoopback(u.hostname)) {
    return u.protocol === 'http:' || u.protocol === 'https:';
  }
  if (u.protocol !== 'https:') return false;
  const bareHost = stripBracketsAndZone(u.hostname);
  if (isIP(bareHost)) return isPublicAddress(bareHost);
  return bareHost.length > 0;
}

function separatorString(sep: SignatureSeparator): string {
  if (sep === 'space' || sep === ' ') return ' ';
  if (sep === 'newline' || sep === '\n') return '\n';
  return '';
}

function cleanSignature(raw: string): string {
  const single = redact(raw)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!single) return '';
  return [...single].slice(0, MAX_SIGNATURE_CHARS).join('');
}

function formatClockParts(nowMs: number, timezone: string) {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
  }
  const parts = fmt.formatToParts(nowMs);
  let year = '0000';
  let month = '00';
  let day = '00';
  let hour = '00';
  let minute = '00';
  let wd = 0;
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  for (const p of parts) {
    if (p.type === 'year') year = p.value;
    else if (p.type === 'month') month = p.value;
    else if (p.type === 'day') day = p.value;
    else if (p.type === 'hour') hour = p.value === '24' ? '00' : p.value;
    else if (p.type === 'minute') minute = p.value;
    else if (p.type === 'weekday' && p.value in wdMap) wd = wdMap[p.value];
  }
  return {
    ymd: `${year}-${month}-${day}`,
    date: `${month}-${day}`,
    time: `${hour}:${minute}`,
    weekday: WEEKDAYS[wd] ?? '周一',
  };
}

function extractRemoteText(raw: string, contentType: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const looksJson = contentType.includes('json') || trimmed.startsWith('{');
  if (looksJson) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === 'string') return cleanSignature(parsed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        for (const k of ['hitokoto', 'text', 'content', 'quote', 'message', 'signature', 'data']) {
          const val = obj[k];
          if (typeof val === 'string' && val.trim()) return cleanSignature(val);
        }
      }
    } catch {
      /* 非合法 JSON 时退回纯文本处理 */
    }
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  return cleanSignature(firstLine);
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      val => { signal.removeEventListener('abort', onAbort); resolve(val); },
      err => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

function fetchPinnedHttps(u: URL, pinned: LookupAddress, signal: AbortSignal): Promise<string> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: string) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const bareHost = stripBracketsAndZone(u.hostname);
    const req = httpsGet({
      hostname: bareHost,
      port: u.port ? Number(u.port) : 443,
      path: `${u.pathname}${u.search}`,
      servername: isIP(bareHost) ? undefined : bareHost,
      signal,
      headers: { Accept: 'text/plain, application/json;q=0.9' },
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'object' && opts !== null && opts.all) {
          cb(null, [{ address: pinned.address, family: pinned.family }]);
        } else {
          cb(null, pinned.address, pinned.family);
        }
      },
    }, res => {
      const status = res.statusCode ?? 0;
      // 严禁跟随 3xx 重定向，防止跳转至内网或云元数据地址。
      if (status < 200 || status >= 300) {
        res.resume();
        finish('');
        return;
      }
      const rawCt = res.headers['content-type'];
      const contentType = (Array.isArray(rawCt) ? rawCt[0] : rawCt ?? '').toLowerCase();
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer | string) => {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        const remaining = REMOTE_MAX_BYTES - total;
        if (remaining > 0) {
          chunks.push(buf.length > remaining ? buf.subarray(0, remaining) : buf);
          total += Math.min(buf.length, remaining);
        }
        if (total >= REMOTE_MAX_BYTES) {
          res.destroy();
          finish(extractRemoteText(Buffer.concat(chunks).toString('utf8'), contentType));
        }
      });
      res.on('end', () => finish(extractRemoteText(Buffer.concat(chunks).toString('utf8'), contentType)));
      res.on('error', () => finish(''));
    });
    req.on('error', () => finish(''));
  });
}

async function fetchRemoteSignature(
  url: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  lookupImpl?: SignatureLookup,
): Promise<string> {
  const trimmed = url.trim();
  if (!trimmed || !isAllowedRemoteSignatureUrl(trimmed)) return '';
  const u = new URL(trimmed);
  const timeout = AbortSignal.timeout(REMOTE_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const loopback = isExplicitLoopback(u.hostname);
  const bareHost = stripBracketsAndZone(u.hostname);
  const ipFamily = isIP(bareHost);

  try {
    if (!loopback) {
      let pinned: LookupAddress | undefined;
      if (ipFamily) {
        if (!isPublicAddress(bareHost)) return '';
        pinned = { address: bareHost, family: ipFamily };
      } else if (lookupImpl || fetchImpl === fetch) {
        const records = await raceAbort(
          lookupImpl ? lookupImpl(bareHost, { all: true }) : lookup(bareHost, { all: true }),
          combined,
        );
        if (!records.length || !records.every(r => isPublicAddress(r.address))) return '';
        pinned = records[0];
      }
      if (fetchImpl === fetch && pinned) {
        return await fetchPinnedHttps(u, pinned, combined);
      }
    }

    const res = await fetchImpl(trimmed, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: combined,
      headers: { Accept: 'text/plain, application/json;q=0.9' },
    });
    if (!res.ok) return '';
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    let body = '';
    if (res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (total < REMOTE_MAX_BYTES) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = REMOTE_MAX_BYTES - total;
          chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
          total += Math.min(value.byteLength, remaining);
        }
      } finally {
        try { await reader.cancel(); } catch { /* ignore */ }
      }
      body = Buffer.concat(chunks).toString('utf8');
    } else {
      body = (await res.text()).slice(0, REMOTE_MAX_BYTES);
    }
    return extractRemoteText(body, contentType);
  } catch {
    return '';
  }
}

function renderTemplate(
  tpl: string,
  clock: ReturnType<typeof formatClockParts>,
  rng: () => number,
  remoteText: string,
): string {
  return tpl
    .replace(/\{\{?time\}?\}/gi, clock.time)
    .replace(/\{\{?date\}?\}/gi, clock.date)
    .replace(/\{\{?ymd\}?\}/gi, clock.ymd)
    .replace(/\{\{?weekday\}?\}/gi, clock.weekday)
    .replace(/\{\{?remote\}?\}/gi, remoteText)
    .replace(/\{\{?pick:([^{}]{1,200})\}?\}/gi, (_full, body: string) => {
      const choices = body.split('|').map(s => s.trim()).filter(Boolean);
      if (!choices.length) return '';
      const idx = Math.min(choices.length - 1, Math.floor(Math.max(0, rng()) * choices.length));
      return choices[idx];
    });
}

function attachSignature(text: string, sig: string, cfg: SignatureConfig): string {
  if (!sig) return text;
  const trimmedText = text.trim();
  if (!trimmedText) return text;
  if (cfg.position === 'prefix') {
    if (trimmedText.startsWith(sig)) return text;
    return `${sig}${separatorString(cfg.separator)}${text}`;
  }
  if (trimmedText.endsWith(sig)) return text;
  return `${text}${separatorString(cfg.separator)}${sig}`;
}

export interface ApplySignatureOptions {
  isDm: boolean;
  timezone: string;
  signal?: AbortSignal;
  nowMs?: number;
  rng?: () => number;
  fetchImpl?: typeof fetch;
  lookupImpl?: SignatureLookup;
}

/** 仅在最终发往 QQ 平台前机械拼接签名；超时或无内容时静默退回原正文，零人设与上下文污染。 */
export async function applySignature(
  text: string,
  cfg: SignatureConfig,
  opts: ApplySignatureOptions,
): Promise<string> {
  if (!cfg.enabled) return text;
  if (opts.isDm && !cfg.applyToDm) return text;
  const rng = opts.rng ?? Math.random;
  const nowMs = opts.nowMs ?? Date.now();
  const remoteUrl = cfg.remoteUrl?.trim() ?? '';
  let rawSig = '';

  if (cfg.mode === 'static') {
    rawSig = cfg.text.trim()
      ? cfg.text
      : remoteUrl ? await fetchRemoteSignature(remoteUrl, opts.signal, opts.fetchImpl, opts.lookupImpl) : '';
  } else if (cfg.mode === 'random') {
    const pool = cfg.text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (pool.length) {
      const idx = Math.min(pool.length - 1, Math.floor(Math.max(0, rng()) * pool.length));
      rawSig = pool[idx];
    } else if (remoteUrl) {
      rawSig = await fetchRemoteSignature(remoteUrl, opts.signal, opts.fetchImpl, opts.lookupImpl);
    }
  } else {
    const clock = formatClockParts(nowMs, opts.timezone);
    const baseTpl = cfg.text.trim() || (remoteUrl ? '{remote}' : '');
    const needsRemote = !!remoteUrl && /\{\{?remote\}?\}/i.test(baseTpl);
    const remoteText = needsRemote
      ? await fetchRemoteSignature(remoteUrl, opts.signal, opts.fetchImpl, opts.lookupImpl)
      : '';
    if (needsRemote && !remoteText) return text;
    rawSig = renderTemplate(baseTpl, clock, rng, remoteText);
  }

  const sig = cleanSignature(rawSig);
  return attachSignature(text, sig, cfg);
}
