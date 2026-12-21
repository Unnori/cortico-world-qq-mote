import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Line } from './normalize.ts';

interface Entry { at: number; digest: string; id?: string }
const lifetime = 24 * 60 * 60_000;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const signature = (text: string) => hash(text.normalize('NFKC').replace(/\s+/gu, ''));

/** 只存发言摘要。请求前先登记，覆盖回声先于回执、平台结果不明及重启补史。 */
export class EchoBook {
  private rows: Entry[] = [];
  private readonly file: string;
  private readonly dir: string;

  static directory(dataDir: string) {
    const dir = resolve(dataDir, 'qqmote', 'echo');
    if (relative(dataDir, dir) !== join('qqmote', 'echo')) throw Error('echo path');
    for (const path of [join(dataDir, 'qqmote'), dir]) {
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (info && !info.isDirectory()) throw Error('echo directory');
    }
    return dir;
  }

  static books(dataDir: string) {
    const dir = EchoBook.directory(dataDir);
    if (!lstatSync(dir, { throwIfNoEntry: false })) return [];
    return readdirSync(dir).filter(file => /^[a-f0-9]{32}\.json$/.test(file))
      .map(file => new EchoBook(dataDir, file.slice(0, 32)));
  }

  constructor(dataDir: string, scope: string) {
    if (!/^[a-f0-9]{32}$/.test(scope)) throw Error('scope');
    this.dir = EchoBook.directory(dataDir);
    this.file = join(this.dir, `${scope}.json`);
    const st = lstatSync(this.file, { throwIfNoEntry: false });
    if (!st) return;
    if (!st.isFile() || st.nlink !== 1 || st.size > 128 * 1024) throw Error('echo file');
    const rows = JSON.parse(readFileSync(this.file, 'utf8'));
    if (!Array.isArray(rows) || rows.length > 500 || rows.some(r => !r || !Number.isSafeInteger(r.at)
      || !/^[a-f0-9]{64}$/.test(r.digest) || (r.id !== undefined && !/^[a-f0-9]{64}$/.test(r.id)))) throw Error('echo data');
    this.rows = rows.filter(r => r.at > Date.now() - lifetime);
  }

  mark(text: string, at: number, id?: string) {
    this.markMany([text], at, id);
  }

  /** 同时登记加签名前后两份正文摘要（单次原子落盘），彻底防止开启号主唤醒后签名微调导致自回声漏判。 */
  markPair(outgoing: string, rawBody: string, at: number, id?: string) {
    const texts = rawBody && rawBody !== outgoing ? [outgoing, rawBody] : [outgoing];
    this.markMany(texts, at, id);
  }

  private markMany(texts: readonly string[], at: number, id?: string) {
    const digests = [...new Set(texts.map(signature))];
    const hashedId = id ? hash(id) : undefined;
    this.rows = this.rows.filter(r => r.at > at - lifetime && !(r.at === at && digests.includes(r.digest))).slice(-(500 - digests.length));
    for (const digest of digests) {
      this.rows.push({ at, digest, ...(hashedId ? { id: hashedId } : {}) });
    }
    mkdirSync(this.dir, { recursive: true });
    const tmp = join(this.dir, `${randomUUID()}.tmp`);
    try {
      writeFileSync(tmp, JSON.stringify(this.rows), { flag: 'wx', mode: 0o600 });
      renameSync(tmp, this.file);
    } finally { rmSync(tmp, { force: true }); }
  }

  matches(line: Line) {
    if (!line.shared) return false;
    const id = hash(line.id);
    const text = line.parts.filter(p => typeof p === 'string' && p !== '[图片]' && p !== '[表情]').join('');
    const digest = signature(text);
    // 容忍本机与 QQ 服务器最多 120 秒时钟偏移，避免早到回声漏判成共号号主发言。
    return this.rows.some(row => row.id ? row.id === id : row.digest === digest && Math.abs(row.at - line.atMs) <= 120_000);
  }

  /** 短窗正文回声防循环闸门：即便平台回声带了不同 message_id，15 秒内与机器人刚发正文一致的共号消息绝不二次唤醒。 */
  matchesRecentText(line: Line, windowMs = 15_000): boolean {
    if (!line.shared) return false;
    const text = line.parts.filter(p => typeof p === 'string' && p !== '[图片]' && p !== '[表情]').join('');
    if (!text.trim()) return false;
    const digest = signature(text);
    return this.rows.some(row => row.digest === digest && Math.abs(row.at - line.atMs) <= windowMs);
  }

  count() { return this.rows.length; }
  clear() { this.rows = []; rmSync(this.file, { force: true }); }
}
