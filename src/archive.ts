import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { redact, type Line } from './normalize.ts';
import { opaqueId } from './scene.ts';
import { repeatLabel, Repetitions } from './repetition.ts';

const { DatabaseSync: SqliteDatabase } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const APP_ID = 0x51514d41; // 'QQMA'
const SCHEMA_VERSION = 2;
const SCOPE_RE = /^[a-f0-9]{32}$/;
const LEGACY_MSG_TABLE_RE = /^msg_([a-f0-9]{32})$/;
const LEGACY_FTS_TABLE_RE = /^fts_([a-f0-9]{32})$/;
const MAX_TEXT_CHARS = 280;
const DIGEST_BATCH_CAP = 500;
const DIGEST_TEXT_BUDGET = 8000;
export const AUTO_DIGEST_COOLDOWN_MS = 20 * 60_000;
const INTERVAL_FALLBACK_MIN_MSGS = 30;
const SEARCH_HIT_CHARS = 140;
const SEARCH_TOTAL_CHARS = 2000;
const SUMMARY_DAY_CHARS = 2400;
const SUMMARY_7D_CHARS = 3200;
const SUMMARY_DAY_FETCH_LIMIT = 30;
const SUMMARY_7D_FETCH_LIMIT = 60;
const MAX_SEARCH_TERMS = 6;
const WRITE_FLUSH_MS = 1_000;
const WRITE_FLUSH_BATCH = 50;
const RECENT_KEY_CAP = 2048;
const PURE_MEDIA_RE = /^(?:\[(?:图片|表情|动画表情|商城表情|语音|视频|文件|转发|卡片|其他消息|截断)\](?:\s*))*$/;
const STRIP_IMAGE_STICKER_RE = /\[(?:图片|表情|动画表情|商城表情)\](?:\s*\[[^[\]\s]{1,16}\])?/g;
const LEADING_STICKER_SUMMARY_RE = /^(?:\s*\[[^[\]\s]{1,16}\])+/;
const ZH_SEGMENTER = new Intl.Segmenter('zh', { granularity: 'word' });
const HAN_CHAR_RE = /\p{Script=Han}/u;

export interface ArchiveMessageRow {
  repeat_count?: number;
  repeat_end?: number;
  id: number;
  msg_id: string;
  at_ms: number;
  sender_id: string;
  account_id: string;
  sender_label: string;
  reply_to: string | null;
  text: string;
  flags: number;
}

export interface DigestBatch {
  repeatLines?: number[];
  scope: string;
  groupId: string;
  timezone: string;
  fromMs: number;
  toMs: number;
  lastRowId: number;
  msgCount: number;
  people: Array<{ ref: string; id: string; accountId?: string; label: string; externalId?: string; sharedPeer?: boolean }>;
  text: string;
}

export interface GroupArchiveStat {
  scope: string;
  groupId: string;
  messages: number;
  undigested: number;
  digests: number;
  lastDigestAt: number;
  digestToday: number;
}

export interface ArchiveStats {
  totalMessages: number;
  totalDigests: number;
  groups: Record<string, GroupArchiveStat>;
}

interface PendingArchiveRow {
  repeat?: ReturnType<Repetitions['accept']>;
  view?: Line['repeat'];
  scope: string;
  groupId: string;
  msgId: string;
  atMs: number;
  senderId: string;
  accountId: string;
  externalId?: string;
  senderLabel: string;
  replyTo: string | null;
  text: string;
  flags: number;
}

function assertScope(scope: string): string {
  if (!SCOPE_RE.test(scope)) throw new Error('Invalid archive scope');
  return scope;
}

/** 面向中英文混合聊天的零依赖分词器：Intl.Segmenter 词切分 + 连续汉字二元组，供 FTS5 倒排索引与查询共口径。 */
export function tokenizeArchiveText(raw: string): string {
  const folded = raw.normalize('NFKC').toLowerCase();
  const tokens = new Set<string>();
  for (const { segment, isWordLike } of ZH_SEGMENTER.segment(folded)) {
    if (!isWordLike) continue;
    const cleaned = segment.trim();
    if (cleaned) tokens.add(cleaned);
  }
  const chars = [...folded];
  for (let i = 0; i < chars.length - 1; i++) {
    if (HAN_CHAR_RE.test(chars[i]) && HAN_CHAR_RE.test(chars[i + 1])) {
      tokens.add(chars[i] + chars[i + 1]);
    }
  }
  return [...tokens].join(' ');
}

export function parseSearchTerms(raw: string): string[] {
  const folded = raw.normalize('NFKC').toLowerCase().trim();
  if (!folded) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of folded.split(/[\s\u3000]+/u)) {
    const term = part.trim();
    if (!term || seen.has(term)) continue;
    seen.add(term);
    out.push(term);
    if (out.length >= MAX_SEARCH_TERMS) break;
  }
  return out;
}

function buildFtsMatchQuery(terms: readonly string[]): string | undefined {
  if (!terms.length) return;
  const groups: string[] = [];
  for (const term of terms) {
    // 含特殊符号或过短单字词交由精确 instr 多词匹配兜底，避免 FTS5 漏召回。
    if ([...term].length < 2) return;
    const subTokens = tokenizeArchiveText(term).split(' ').filter(t => [...t].length >= 2 || /^[a-z0-9]+$/i.test(t));
    if (!subTokens.length) return;
    const quoted = subTokens.slice(0, 6).map(t => `"${t.replace(/"/g, '""')}"`);
    groups.push(quoted.length === 1 ? quoted[0] : `(${quoted.join(' AND ')})`);
  }
  return groups.join(' AND ');
}

const WEEKDAY_SHORT_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;

function makeTimeFormatter(timezone: string) {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone?.trim() || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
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
      hourCycle: 'h23',
    });
  }
  return (ms: number) => {
    const parts = fmt.formatToParts(ms);
    let y = '0000', mo = '00', d = '00', h = '00', mi = '00';
    for (const p of parts) {
      if (p.type === 'year') y = p.value;
      else if (p.type === 'month') mo = p.value;
      else if (p.type === 'day') d = p.value;
      else if (p.type === 'hour') h = p.value === '24' ? '00' : p.value;
      else if (p.type === 'minute') mi = p.value;
    }
    const dow = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))).getUTCDay();
    return { ymd: `${y}-${mo}-${d}`, md: `${mo}-${d}`, wd: WEEKDAY_SHORT_ZH[dow] ?? '日', hm: `${h}:${mi}` };
  };
}

/** 抽取纯文本脱敏正文：彻底剔除所有表情包（含 [图片][自定义表情名]）与图片占位及链接，只保留实质人话。 */
export function extractArchiveText(line: Line, labelOf?: (sender: string) => string | undefined): string | undefined {
  const imageParts = new Set<number>();
  for (const m of line.media ?? []) {
    if (m.type === 'image') imageParts.add(m.part);
  }
  const kept: string[] = [];
  let prevWasImageOrSticker = false;
  for (let i = 0; i < line.parts.length; i++) {
    const part = line.parts[i];
    if (typeof part !== 'string') {
      prevWasImageOrSticker = false;
      const target = labelOf?.(part.at);
      kept.push(target ? `@${target}` : '@提及');
      continue;
    }
    if (imageParts.has(i) || part === '[图片]' || part === '[表情]' || part === '[动画表情]' || part === '[商城表情]') {
      prevWasImageOrSticker = true;
      continue;
    }
    let textPart = part;
    if (prevWasImageOrSticker) {
      textPart = textPart.replace(LEADING_STICKER_SUMMARY_RE, '');
      prevWasImageOrSticker = false;
    }
    if (textPart) kept.push(textPart);
  }
  const rendered = kept.join('');
  const clean = redact(rendered)
    .replace(STRIP_IMAGE_STICKER_RE, ' ')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '[链接]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!clean) return;
  if (PURE_MEDIA_RE.test(clean)) return;
  const chars = [...clean];
  return chars.length > MAX_TEXT_CHARS ? `${chars.slice(0, MAX_TEXT_CHARS - 1).join('')}…` : clean;
}

/**
 * 本地 7 天滚动文字流水账（单库 + 统一 messages/messages_fts 表 + 1 秒批量事务写缓冲 + 阶段摘要 digests）。
 * 严禁存任何图片/语音/视频二进制或下载链接；所有跨群读写均在单网关强制校验并绑定 scope。
 */
export class ArchiveStore {
  readonly location: string;
  readonly timezone: string;
  private db?: DatabaseSync;
  private ftsSupported?: boolean;
  private ftsSynced = false;
  private readonly pendingWrites: PendingArchiveRow[] = [];
  private readonly repetitions = new Map<string, Repetitions>();
  private readonly pendingKeys = new Set<string>();
  private readonly recentWrittenKeys = new Set<string>();
  private flushTimer?: ReturnType<typeof setTimeout>;
  private retryMs = 0;
  private readonly formatTime;

  constructor(dataDir: string, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone, private readonly onWriteError?: (pending: number) => void) {
    this.location = join(dataDir, 'qqmote', 'archive.sqlite');
    this.timezone = timezone;
    this.formatTime = makeTimeFormatter(timezone);
  }

  private rememberKey(key: string): void {
    this.recentWrittenKeys.add(key);
    if (this.recentWrittenKeys.size > RECENT_KEY_CAP) {
      const oldest = this.recentWrittenKeys.values().next().value;
      if (oldest !== undefined) this.recentWrittenKeys.delete(oldest);
    }
  }

  private ensureUnifiedFts(db: DatabaseSync): boolean {
    if (this.ftsSupported === false) return false;
    if (this.ftsSynced) return true;
    try {
      db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(tokens, tokenize='unicode61 remove_diacritics 2');`);
      this.ftsSupported = true;
      const maxFts = Number(db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM messages_fts').get()?.m ?? 0);
      const maxMsg = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM messages').get()?.m ?? 0);
      if (maxMsg > maxFts) {
        const missing = db.prepare('SELECT id, text FROM messages WHERE id > ? ORDER BY id ASC')
          .all(maxFts) as Array<{ id: number; text: string }>;
        if (missing.length) {
          const insert = db.prepare('INSERT OR REPLACE INTO messages_fts(rowid, tokens) VALUES(?, ?)');
          db.exec('BEGIN IMMEDIATE');
          try {
            for (const row of missing) {
              insert.run(row.id, tokenizeArchiveText(row.text));
            }
            db.exec('COMMIT');
          } catch (err) {
            try { db.exec('ROLLBACK'); } catch { /* ignore */ }
            throw err;
          }
        }
      }
      this.ftsSynced = true;
      return true;
    } catch {
      this.ftsSupported = false;
      return false;
    }
  }

  private migrateV1ToV2(db: DatabaseSync): void {
    const legacyTables = (db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all() as Array<{ name: string }>)
      .map(r => r.name);
    const legacyMsgScopes = new Set<string>();
    const legacyDropTables: string[] = [];
    for (const name of legacyTables) {
      const msgMatch = LEGACY_MSG_TABLE_RE.exec(name);
      if (msgMatch) {
        legacyMsgScopes.add(msgMatch[1]);
        legacyDropTables.push(name);
      } else if (LEGACY_FTS_TABLE_RE.test(name)) {
        legacyDropTables.push(name);
      }
    }

    let ftsReady = false;
    try {
      db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(tokens, tokenize='unicode61 remove_diacritics 2');`);
      ftsReady = true;
      this.ftsSupported = true;
    } catch {
      this.ftsSupported = false;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS messages(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          scope TEXT NOT NULL,
          msg_id TEXT NOT NULL,
          at_ms INTEGER NOT NULL,
          sender_id TEXT NOT NULL,
          account_id TEXT NOT NULL DEFAULT '',
          sender_label TEXT NOT NULL,
          reply_to TEXT,
          text TEXT NOT NULL,
          flags INTEGER NOT NULL DEFAULT 0,
          UNIQUE(scope, msg_id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS idx_messages_scope_at ON messages(scope, at_ms DESC);
        CREATE INDEX IF NOT EXISTS idx_messages_scope_id ON messages(scope, id);
      `);

      const channels = db.prepare('SELECT scope, last_digest_id FROM meta_channels').all() as Array<{
        scope: string;
        last_digest_id: number;
      }>;
      const digestWatermarkByScope = new Map<string, number>();
      for (const ch of channels) {
        if (SCOPE_RE.test(ch.scope)) digestWatermarkByScope.set(ch.scope, ch.last_digest_id ?? 0);
      }

      const insMsg = db.prepare(`
        INSERT OR IGNORE INTO messages(scope, msg_id, at_ms, sender_id, account_id, sender_label, reply_to, text, flags)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insFts = ftsReady
        ? db.prepare('INSERT OR REPLACE INTO messages_fts(rowid, tokens) VALUES(?, ?)')
        : undefined;
      const updWatermark = db.prepare('UPDATE meta_channels SET last_digest_id = ? WHERE scope = ?');

      for (const scope of legacyMsgScopes) {
        const tbl = `msg_${scope}`;
        const oldWatermark = digestWatermarkByScope.get(scope) ?? 0;
        let newWatermark = 0;
        const rows = db.prepare(
          `SELECT id, msg_id, at_ms, sender_id, account_id, sender_label, reply_to, text, flags FROM ${tbl} ORDER BY id ASC`,
        ).all() as unknown as ArchiveMessageRow[];
        for (const r of rows) {
          const res = insMsg.run(
            scope, r.msg_id, r.at_ms, r.sender_id, r.account_id ?? '', r.sender_label, r.reply_to ?? null, r.text, r.flags ?? 0,
          );
          if (Number(res.changes) > 0) {
            const newId = Number(res.lastInsertRowid);
            if (r.id <= oldWatermark && newId > newWatermark) newWatermark = newId;
            if (insFts) {
              try { insFts.run(newId, tokenizeArchiveText(r.text)); } catch { /* ignore */ }
            }
          }
        }
        if (digestWatermarkByScope.has(scope)) {
          updWatermark.run(newWatermark, scope);
        }
      }

      for (const tbl of legacyDropTables) {
        db.exec(`DROP TABLE IF EXISTS ${tbl};`);
      }
      db.exec(`PRAGMA user_version=${SCHEMA_VERSION};`);
      db.exec('COMMIT');
      if (ftsReady) this.ftsSynced = true;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  private open(createIfMissing: boolean): DatabaseSync | undefined {
    if (this.db) return this.db;
    if (!createIfMissing && !existsSync(this.location)) return;
    mkdirSync(dirname(this.location), { recursive: true });
    const db = new SqliteDatabase(this.location);
    try {
      db.exec(`
        PRAGMA busy_timeout=3000;
        PRAGMA foreign_keys=ON;
        PRAGMA trusted_schema=OFF;
        PRAGMA synchronous=NORMAL;
        PRAGMA secure_delete=ON;
        PRAGMA journal_mode=WAL;
      `);
      const version = Number(db.prepare('PRAGMA user_version').get()!.user_version);
      const app = Number(db.prepare('PRAGMA application_id').get()!.application_id);
      if (version === 0 && app === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
        db.exec(`
          CREATE TABLE meta_channels(
            scope TEXT PRIMARY KEY,
            group_id TEXT NOT NULL,
            last_digest_id INTEGER NOT NULL DEFAULT 0,
            last_digest_at INTEGER NOT NULL DEFAULT 0,
            digest_day TEXT NOT NULL DEFAULT '',
            digest_today INTEGER NOT NULL DEFAULT 0
          ) STRICT;
          CREATE TABLE messages(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            scope TEXT NOT NULL,
            msg_id TEXT NOT NULL,
            at_ms INTEGER NOT NULL,
            sender_id TEXT NOT NULL,
            account_id TEXT NOT NULL DEFAULT '',
            sender_label TEXT NOT NULL,
            reply_to TEXT,
            text TEXT NOT NULL,
            flags INTEGER NOT NULL DEFAULT 0,
            UNIQUE(scope, msg_id)
          ) STRICT;
          CREATE INDEX idx_messages_scope_at ON messages(scope, at_ms DESC);
          CREATE INDEX idx_messages_scope_id ON messages(scope, id);
          CREATE TABLE digests(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            scope TEXT NOT NULL,
            group_id TEXT NOT NULL,
            day TEXT NOT NULL,
            from_ms INTEGER NOT NULL,
            to_ms INTEGER NOT NULL,
            msg_count INTEGER NOT NULL,
            summary TEXT NOT NULL,
            created_at INTEGER NOT NULL
          ) STRICT;
          CREATE INDEX idx_digests_scope_day ON digests(scope, day DESC, to_ms DESC);
          PRAGMA application_id=${APP_ID};
          PRAGMA user_version=${SCHEMA_VERSION};
        `);
        this.ensureUnifiedFts(db);
      } else if (version === 1 && app === APP_ID) {
        this.migrateV1ToV2(db);
      } else if (version !== SCHEMA_VERSION || app !== APP_ID) {
        throw new Error('Archive database schema mismatch');
      }
      // 仅用于管理面第三方证据溯源映射（scope + opaque sender_id -> 原始 QQ 号），绝不进入 LLM 文本。
      db.exec(`
        CREATE TABLE IF NOT EXISTS meta_senders(
          scope TEXT NOT NULL,
          sender_id TEXT NOT NULL,
          external_id TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY(scope, sender_id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(scope, sender_id);
        CREATE TABLE IF NOT EXISTS repeat_state(scope TEXT PRIMARY KEY, tail TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS repeat_summary(
          scope TEXT NOT NULL, head TEXT NOT NULL, n INTEGER NOT NULL, end_ms INTEGER NOT NULL,
          PRIMARY KEY(scope, head),
          FOREIGN KEY(scope, head) REFERENCES messages(scope, msg_id) ON DELETE CASCADE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS repeat_links(
          scope TEXT NOT NULL, msg_id TEXT NOT NULL, head TEXT, at_ms INTEGER NOT NULL,
          PRIMARY KEY(scope, msg_id),
          FOREIGN KEY(scope, head) REFERENCES messages(scope, msg_id) ON DELETE CASCADE
        ) STRICT;
        CREATE INDEX IF NOT EXISTS idx_repeat_head ON repeat_links(scope, head);
      `);
      this.db = db;
      return db;
    } catch (err) {
      try { db.close(); } catch { /* ignore */ }
      throw err;
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      try { this.flush(); } catch { /* flush 已保留批次并安排重试 */ }
    }, this.retryMs || WRITE_FLUSH_MS);
    this.flushTimer.unref();
  }

  private tracker(scope: string): Repetitions {
    let tracker = this.repetitions.get(scope);
    if (!tracker) {
      const row = this.open(false)?.prepare('SELECT tail FROM repeat_state WHERE scope=?').get(scope);
      tracker = new Repetitions(row?.tail as string | undefined);
      this.repetitions.set(scope, tracker);
    }
    return tracker;
  }

  /** 回填只还原已知标记，不推进现场序列。被折叠掉的消息 ID 仍能定位匿名首行。 */
  restoreRepeat(scope: string, line: Line): boolean {
    const hit = this.lookupRepeat(scope, line.id);
    if (!hit) return false;
    line.repeat = hit.view;
    return true;
  }

  /** 本机详情以原触发消息定位分区。只读消息号，不将旧分区交给搜索、消化或模型。 */
  detailBuckets(group:string,scope:string,atMs:number,triggerKey:string,ambient:boolean,sender:string) {
    assertScope(scope);
    if(!Number.isSafeInteger(atMs) || atMs<=0 || !SCOPE_RE.test(triggerKey) || !SCOPE_RE.test(sender)) return [];
    const buckets=new Set<string>();
    const match=(bucket:string,id:string)=>{
      if(opaqueId(scope,`${ambient?'ambient':'message'}:${id}`)===triggerKey) buckets.add(bucket);
    };
    for(const row of this.pendingWrites) {
      if(row.groupId===group && row.atMs===atMs && row.senderId===sender && !(row.flags&1)) match(row.scope,row.msgId);
    }
    const rows=this.open(false)?.prepare(`
      SELECT m.scope,m.msg_id FROM meta_channels c JOIN messages m ON m.scope=c.scope
      WHERE c.group_id=? AND m.at_ms=? AND m.sender_id=? AND (m.flags&1)=0
    `).all(group,atMs,sender);
    for(const row of rows??[]) match(String(row.scope),String(row.msg_id));
    // Rebuilding a live trigger can write it once on each side of a rotation.
    return [...buckets];
  }

  /** 仅供本机动态详情：限定分区、秒和机器人身份，包含尚未落盘的一批。 */
  botReplyAt(scope: string, atMs: number, turn: string, key?: string): string | undefined {
    assertScope(scope);
    if (!Number.isSafeInteger(atMs) || atMs <= 0) return;
    const matches = (id: string) => key === undefined || opaqueId(scope, `${turn}:${id}`) === key;
    const hits: string[] = [];
    for (const row of this.pendingWrites) {
      if (row.scope === scope && row.atMs === atMs && row.senderId === 'bot' && (row.flags & 1)
          && matches(row.msgId)) hits.push(row.text);
    }
    const rows = this.open(false)?.prepare(`
      SELECT msg_id, text FROM messages WHERE scope=? AND at_ms=? AND sender_id='bot' AND (flags & 1)=1
    `).all(scope, atMs);
    for (const row of rows ?? []) {
      if (matches(String(row.msg_id))) hits.push(String(row.text));
    }
    return hits.length === 1 && hits[0] ? hits[0] : undefined;
  }

  /** 只还原本群被直接引用的一行；不递归解引用，不把脱敏存档当作可写卡的完整原话。 */
  quotedLine(scope: string, id: string, self: string): Line | undefined {
    const hit = this.lookupRepeat(assertScope(scope), id);
    if (!hit?.text) return;
    const base = { id, parts: [hit.text], intact: false, called: false, mention: false, repeat: hit.view };
    if (hit.view?.status === 'merged') {
      return { ...base, atMs: hit.view.from, sender: '', label: '' };
    }
    const pending = this.pendingKeys.has(`${scope}\0${id}`)
      ? this.pendingWrites.find(r => r.scope === scope && r.msgId === id) : undefined;
    const row = pending ?? this.open(false)?.prepare(`
      SELECT m.flags, m.at_ms atMs, m.sender_label senderLabel, s.external_id externalId
      FROM messages m LEFT JOIN meta_senders s ON s.scope=m.scope AND s.sender_id=m.sender_id
      WHERE m.scope=? AND m.msg_id=?
    `).get(scope, id);
    if (!row) return;
    const flags = Number(row.flags);
    const bot = !!(flags & 1), shared = !!(flags & 2);
    const sender = bot ? self : shared ? `shared:${self}` : String(row.externalId ?? '');
    if (!shared && !/^[1-9]\d*$/.test(sender)) return;
    return { ...base, sender, bot, shared, ignored: !!(flags & 4), ...(flags & 8 ? {peerBot:'Bot'} : {}), atMs: Number(row.atMs),
      ...(flags & 32 ? {sharedPeer:true} : {}), label: String(row.senderLabel), archivedMedia: !!(flags & 16) };
  }

  private lookupRepeat(scope: string, id: string): { view?: Line['repeat']; text: string } | undefined {
    const pending = this.pendingKeys.has(`${scope}\0${id}`)
      && this.pendingWrites.find(r => r.scope === scope && r.msgId === id);
    if (pending) {
      return { view: pending.view, text: pending.text };
    }
    const db = this.open(false);
    if (!db) return;
    const hit = db.prepare(`
      SELECT m.msg_id head, m.at_ms, m.text, s.n, s.end_ms FROM messages m
      LEFT JOIN repeat_summary s ON s.scope=m.scope AND s.head=m.msg_id
      WHERE m.scope=? AND m.msg_id=COALESCE(
        (SELECT head FROM repeat_links WHERE scope=? AND msg_id=?), ?
      )
    `).get(scope, scope, id, id);
    if (!hit) return db.prepare('SELECT 1 FROM repeat_links WHERE scope=? AND msg_id=?').get(scope, id)
      ? { text: '' } : undefined;
    const head = String(hit.head);
    const view = this.tracker(scope).find(head) ?? (hit.n ? {
      head, from: Number(hit.at_ms), to: Number(hit.end_ms), status: 'merged', count: Number(hit.n),
    } : undefined);
    return { view, text: String(hit.text) };
  }

  private saveTail(db: DatabaseSync, scope: string) {
    const tracker = this.repetitions.get(scope);
    if (tracker) db.prepare('INSERT OR REPLACE INTO repeat_state(scope,tail) VALUES(?,?)').run(scope, tracker.save());
  }

  /** 未决尾部随时可能匿名化；消化游标只能越过已确定的前缀。 */
  private digestLimit(db: DatabaseSync, scope: string): number {
    const heads = this.tracker(scope).pendingHeads();
    if (!heads.length) return Number.MAX_SAFE_INTEGER;
    return Number(db.prepare('SELECT MIN(id) AS stop FROM messages WHERE scope=? AND msg_id IN (?,?)')
      .get(scope, heads[0], heads[1] ?? null)?.stop ?? Number.MAX_SAFE_INTEGER);
  }

  /** 将内存积攒的流水账队列在单事务中批量落盘（含 meta_channels、messages 与 messages_fts）。 */
  flush(): number {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (!this.pendingWrites.length) return 0;
    let inserted: number;
    try {
      inserted = this.writeBatch(this.pendingWrites);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isForeignKeyError = /FOREIGN KEY constraint failed/i.test(msg);
      if (!isForeignKeyError) {
        const firstFailure = !this.retryMs;
        this.retryMs = Math.min(30_000, this.retryMs * 2 || WRITE_FLUSH_MS);
        this.scheduleFlush();
        if (firstFailure) this.onWriteError?.(this.pendingWrites.length);
        throw err;
      }
      // 仅在永久性外键约束错误时逐条隔离写入，仅丢弃失败行，绝不永久堵死队列与面板。
      let rescued = 0;
      const snapshot = [...this.pendingWrites];
      this.pendingWrites.length = 0;
      this.pendingKeys.clear();
      this.retryMs = 0;
      for (const row of snapshot) {
        try {
          rescued += this.writeBatch([row]);
          this.rememberKey(`${row.scope}\0${row.msgId}`);
        } catch {
          // Drop only the permanently invalid row so subsequent reads/writes recover.
        }
      }
      return rescued;
    }
    // 同步事务提交后才确认去重；打开库、取锁或提交失败时整批仍可重试。
    for (const key of this.pendingKeys) this.rememberKey(key);
    this.pendingWrites.length = 0;
    this.pendingKeys.clear();
    this.retryMs = 0;
    return inserted;
  }

  private writeBatch(batch: readonly PendingArchiveRow[]): number {
    const db = this.open(true)!;
    const ftsOk = this.ensureUnifiedFts(db);
    let inserted = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      const upsertMeta = db.prepare(`
        INSERT INTO meta_channels(scope, group_id) VALUES(?, ?)
        ON CONFLICT(scope) DO UPDATE SET group_id=excluded.group_id
      `);
      const insMsg = db.prepare(`
        INSERT OR IGNORE INTO messages(scope, msg_id, at_ms, sender_id, account_id, sender_label, reply_to, text, flags)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insFts = ftsOk
        ? db.prepare('INSERT OR REPLACE INTO messages_fts(rowid, tokens) VALUES(?, ?)')
        : undefined;
      const upsertSender = db.prepare(`
        INSERT INTO meta_senders(scope, sender_id, external_id, updated_at) VALUES(?, ?, ?, ?)
        ON CONFLICT(scope, sender_id) DO UPDATE SET external_id=excluded.external_id, updated_at=excluded.updated_at
      `);

      const seenMeta = new Map<string, string>();
      const seenSenders = new Map<string, { scope: string; senderId: string; externalId: string; atMs: number }>();
      for (const row of batch) {
        seenMeta.set(row.scope, row.groupId);
        if (row.externalId && row.text && !row.repeat?.merged) {
          seenSenders.set(`${row.scope}\0${row.senderId}`, {
            scope: row.scope, senderId: row.senderId, externalId: row.externalId, atMs: row.atMs,
          });
        }
      }
      for (const [scope, groupId] of seenMeta) upsertMeta.run(scope, groupId);
      for (const s of seenSenders.values()) upsertSender.run(s.scope, s.senderId, s.externalId, s.atMs);

      const link = db.prepare('INSERT OR REPLACE INTO repeat_links(scope,msg_id,head,at_ms) VALUES(?,?,?,?)');
      const summary = db.prepare('INSERT OR REPLACE INTO repeat_summary(scope,head,n,end_ms) VALUES(?,?,?,?)');
      const findMsg = db.prepare('SELECT id FROM messages WHERE scope=? AND msg_id=?');
      const members = db.prepare(`SELECT id, sender_id FROM messages WHERE scope=? AND
        (msg_id=? OR msg_id IN (SELECT msg_id FROM repeat_links WHERE scope=? AND head=?))`);
      const dropFts = ftsOk ? db.prepare('DELETE FROM messages_fts WHERE rowid=?') : undefined;
      const dropRow = db.prepare('DELETE FROM messages WHERE id=?');
      const orphaned = new Map<string, [string, string]>();
      for (const row of batch) {
        const { scope, msgId, repeat } = row;
        let resolvedRepeat = repeat;
        if (resolvedRepeat && resolvedRepeat.head !== msgId && !findMsg.get(scope, resolvedRepeat.head)) {
          this.repetitions.get(scope)?.forget(resolvedRepeat.head);
          resolvedRepeat = undefined;
        }
        if (!row.text || (resolvedRepeat && resolvedRepeat.head !== msgId)) {
          const headId = resolvedRepeat && resolvedRepeat.head !== msgId ? resolvedRepeat.head : null;
          link.run(scope, msgId, headId, row.atMs);
        }
        if (!row.text) continue;
        if (resolvedRepeat?.merged) {
          const head = resolvedRepeat.head;
          const first = findMsg.get(scope, head) as { id: number } | undefined;
          if (!first) {
            this.repetitions.get(scope)?.forget(head);
          } else {
            if (resolvedRepeat.formed) {
              for (const member of members.all(scope, head, scope, head)) {
                const sender = String(member.sender_id);
                orphaned.set(`${scope}\0${sender}`, [scope, sender]);
                if (member.id === first.id) continue;
                dropFts?.run(member.id);
                dropRow.run(member.id);
              }
              db.prepare(`UPDATE messages SET sender_id='', account_id='', sender_label='' WHERE id=?`).run(first.id);
            }
            summary.run(scope, head, resolvedRepeat.count, row.atMs);
            continue;
          }
        }
        const res = insMsg.run(
          row.scope, row.msgId, row.atMs, row.senderId, row.accountId, row.senderLabel, row.replyTo, row.text, row.flags,
        );
        if (Number(res.changes) > 0) {
          inserted++;
          if (insFts) {
            try { insFts.run(Number(res.lastInsertRowid), tokenizeArchiveText(row.text)); } catch { /* ignore */ }
          }
        }
      }
      const forget = db.prepare(`DELETE FROM meta_senders WHERE scope=? AND sender_id=?
        AND NOT EXISTS (SELECT 1 FROM messages WHERE scope=? AND sender_id=?)`);
      for (const [scope, sender] of orphaned.values()) forget.run(scope, sender, scope, sender);
      for (const scope of seenMeta.keys()) this.saveTail(db, scope);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return inserted;
  }

  appendMessage(
    scope: string,
    groupId: string,
    line: Line,
    opts: {
      identityScope?:string;
      accountScope?: string;
      labelOf?: (sender: string) => string | undefined;
      backfill?: boolean;
      followUp?: boolean;
      onReplay?: () => void;
      onDigestReady?: () => void;
    } = {},
  ): boolean {
    const safeScope = assertScope(scope);
    const text = extractArchiveText(line, opts.labelOf);
    if (!text && opts.backfill) return false;
    const key = `${safeScope}\0${line.id}`;
    if (this.restoreRepeat(scope, line) || this.recentWrittenKeys.has(key)) {
      opts.onReplay?.();
      return false;
    }
    if (line.reply && !opts.backfill) {
      const quote = this.lookupRepeat(scope, line.reply);
      if (quote?.view?.status === 'merged') line.repeatQuote = { view: quote.view, text: quote.text };
    }

    const senderId = line.bot ? 'bot' : opaqueId(opts.identityScope??safeScope, line.sender);
    const accountId = !line.bot && !line.shared && opts.accountScope
      ? opaqueId(opts.accountScope, line.sender)
      : '';
    const externalId = !line.bot && !line.shared && /^[1-9]\d*$/.test(line.sender)
      ? line.sender
      : undefined;
    const flags = (line.bot ? 1 : 0) | (line.shared ? 2 : 0) | (line.ignored ? 4 : 0) | (line.peerBot ? 8 : 0)
      | (line.media?.length || line.forwards?.length ? 16 : 0) | (line.sharedPeer ? 32 : 0);
    const label = [...redact(line.label || (line.bot ? '我' : '群友'))].slice(0, 20).join('');

    const tracker = opts.backfill ? undefined : this.tracker(scope);
    const uncertain = tracker?.pendingHeads() ?? [];
    const repeat = tracker?.accept(line, senderId, !!text && !opts.followUp);
    this.pendingKeys.add(key);
    this.pendingWrites.push({
      repeat, view: line.repeat,
      scope: safeScope,
      groupId,
      msgId: line.id,
      atMs: line.atMs,
      senderId,
      accountId,
      ...(externalId ? { externalId } : {}),
      senderLabel: label,
      replyTo: line.reply ?? null,
      text: text ?? '',
      flags,
    });
    if (!this.retryMs && this.pendingWrites.length >= WRITE_FLUSH_BATCH) {
      this.flush();
    } else {
      this.scheduleFlush();
    }
    if ((text && !repeat) || repeat?.formed || uncertain.some(head => !tracker?.find(head))) opts.onDigestReady?.();
    return !!text;
  }

  /** 按保留天数清理统一 messages 表、FTS5 索引与旧阶段摘要，默认 7 天滚动过期。 */
  pruneExpired(retentionDays: number, nowMs = Date.now()): { messages: number; digests: number } {
    this.flush();
    const db = this.open(false);
    if (!db) return { messages: 0, digests: 0 };
    const days = Math.max(1, Math.min(14, Math.floor(retentionDays)));
    const cutoff = nowMs - days * 86_400_000;
    const ftsOk = this.ensureUnifiedFts(db);
    let messages = 0;
    let digests = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (ftsOk) {
        try {
          db.prepare('DELETE FROM messages_fts WHERE rowid IN (SELECT id FROM messages WHERE at_ms < ?)').run(cutoff);
        } catch { /* ignore */ }
      }
      messages = Number(db.prepare('DELETE FROM messages WHERE at_ms < ?').run(cutoff).changes);
      db.prepare('DELETE FROM repeat_links WHERE head IS NULL AND at_ms < ?').run(cutoff);
      for (const row of db.prepare('SELECT scope FROM repeat_state').all()) {
        const scope = String(row.scope);
        this.tracker(scope).prune(cutoff);
        this.saveTail(db, scope);
      }
      digests = Number(db.prepare('DELETE FROM digests WHERE to_ms < ?').run(cutoff).changes);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return { messages, digests };
  }

  /** 查询今日全账号跨全部群已执行的自动消化总次数（供 digest.maxGlobalPerDay 全局预算闸门使用）。 */
  globalDigestsToday(nowMs = Date.now()): number {
    this.flush();
    const db = this.open(false);
    if (!db) return 0;
    const today = this.formatTime(nowMs).ymd;
    const row = db.prepare('SELECT COALESCE(SUM(digest_today), 0) AS n FROM meta_channels WHERE digest_day = ?')
      .get(today) as { n: number } | undefined;
    return Number(row?.n ?? 0);
  }

  /** 查询单群当前未消化的非 Bot 发言条数（供大积压排程判断是否续排下一轮冷却批次）。 */
  undigestedCount(scope: string): number {
    this.flush();
    const db = this.open(false);
    if (!db) return 0;
    const safeScope = assertScope(scope);
    const meta = db.prepare('SELECT last_digest_id FROM meta_channels WHERE scope=?').get(safeScope) as {
      last_digest_id: number;
    } | undefined;
    if (!meta) return 0;
    return Number(
      db.prepare('SELECT count(*) AS n FROM messages WHERE scope=? AND id > ? AND (flags & 9) = 0')
        .get(safeScope, meta.last_digest_id)?.n ?? 0,
    );
  }

  /** 检查单个群是否满足后台批量消化条件（支持自动阈值/20分钟冷却防连射与手动强制触发）。 */
  pendingBatch(
    scope: string,
    opts: {
      batchMessages: number;
      intervalMin: number;
      maxPerDay: number;
      force?: boolean;
      nowMs?: number;
    },
  ): DigestBatch | undefined {
    this.flush();
    const db = this.open(false);
    if (!db) return;
    const safeScope = assertScope(scope);
    const meta = db.prepare(
      'SELECT group_id, last_digest_id, last_digest_at, digest_day, digest_today FROM meta_channels WHERE scope=?',
    ).get(safeScope) as {
      group_id: string;
      last_digest_id: number;
      last_digest_at: number;
      digest_day: string;
      digest_today: number;
    } | undefined;
    if (!meta) return;

    const nowMs = opts.nowMs ?? Date.now();
    const today = this.formatTime(nowMs).ymd;
    const digestToday = meta.digest_day === today ? meta.digest_today : 0;
    if (!opts.force) {
      if (digestToday >= opts.maxPerDay) return;
      if (meta.last_digest_at > 0 && nowMs - meta.last_digest_at < AUTO_DIGEST_COOLDOWN_MS) return;
    }

    const limit = this.digestLimit(db, safeScope);
    const totalUndigested = Number(
      db.prepare('SELECT count(*) AS n FROM messages WHERE scope=? AND id > ? AND id < ? AND (flags & 9) = 0')
        .get(safeScope, meta.last_digest_id, limit)?.n ?? 0,
    );
    if (opts.force) {
      if (totalUndigested < 5) return;
    } else {
      const elapsedOk = meta.last_digest_at === 0
        ? totalUndigested >= opts.batchMessages
        : (nowMs - meta.last_digest_at >= opts.intervalMin * 60_000 && totalUndigested >= INTERVAL_FALLBACK_MIN_MSGS);
      if (totalUndigested < opts.batchMessages && !elapsedOk) return;
    }

    const rows = db.prepare(`
      SELECT m.*, s.n repeat_count, s.end_ms repeat_end
      FROM messages m LEFT JOIN repeat_summary s ON s.scope=m.scope AND s.head=m.msg_id
      WHERE m.scope=? AND id > ? AND id < ? AND (flags & 8) = 0
      ORDER BY id ASC
      LIMIT ?
    `).all(safeScope, meta.last_digest_id, limit, DIGEST_BATCH_CAP) as unknown as ArchiveMessageRow[];
    if (!rows.length) return;

    const externalBySender = new Map<string, string>();
    try {
      const sRows = db.prepare('SELECT sender_id, external_id FROM meta_senders WHERE scope=?')
        .all(safeScope) as Array<{ sender_id: string; external_id: string }>;
      for (const s of sRows) externalBySender.set(s.sender_id, s.external_id);
    } catch { /* ignore */ }

    const peopleMap = new Map<string, DigestBatch['people'][number]>();
    const repeatLines: number[] = [];
    const lines: string[] = [];
    let usedChars = 0;
    let lastRow = rows[0];
    let firstIncludedAtMs: number | undefined;
    let lastIncludedAtMs: number | undefined;
    let includedCount = 0;

    for (const row of rows) {
      const isBot = (row.flags & 1) !== 0;
      const isShared = (row.flags & 2) !== 0;
      let who: string;
      if (row.repeat_count) {
        who = repeatLabel(row.repeat_count);
      } else if (isBot) {
        who = '我';
      } else if (isShared) {
        who = `${row.sender_label}`;
      } else {
        // 免唤醒黑名单（flags & 4）在消化批次中照常分配 pX，由 bot-mote 对应卡片的 allowAutoMemory 开关统一决定是否记卡。
        let p = peopleMap.get(row.sender_id);
        if (!p) {
          const extId = externalBySender.get(row.sender_id);
          p = {
            ref: `p${peopleMap.size + 1}`,
            id: row.sender_id,
            ...(row.account_id ? { accountId: row.account_id } : {}),
            label: row.sender_label,
            ...(extId ? { externalId: extId } : {}),
          };
          peopleMap.set(row.sender_id, p);
        } else if (row.sender_label && row.sender_label !== '群友') {
          p.label = row.sender_label;
        }
        if (row.flags & 32) p.sharedPeer = true;
        who = `${p.ref}(${p.label})`;
      }
      const stamp = this.formatTime(row.at_ms);
      const end = row.repeat_end ? this.formatTime(row.repeat_end) : undefined;
      const until = end ? `–${end.ymd !== stamp.ymd ? end.md + ' ' : ''}${end.hm}` : '';
      const entry = `${stamp.md}(${stamp.wd}) ${stamp.hm}${until} ${who}: ${row.text}`;
      if (lines.length > 0 && usedChars + entry.length + 1 > DIGEST_TEXT_BUDGET) break;
      if (row.repeat_count) repeatLines.push(lines.length);
      lines.push(entry);
      usedChars += entry.length + 1;
      if (firstIncludedAtMs === undefined) firstIncludedAtMs = row.at_ms;
      lastIncludedAtMs = row.at_ms;
      lastRow = row;
      includedCount++;
    }
    if (!includedCount) return;

    return {
      scope: safeScope,
      groupId: meta.group_id,
      timezone: this.timezone,
      fromMs: firstIncludedAtMs ?? rows[0].at_ms,
      toMs: lastIncludedAtMs ?? lastRow.at_ms,
      lastRowId: lastRow.id,
      msgCount: includedCount,
      people: [...peopleMap.values()],
      ...(repeatLines.length ? { repeatLines } : {}),
      text: lines.join('\n'),
    };
  }

  recordDigest(
    scope: string,
    groupId: string,
    lastRowId: number,
    fromMs: number,
    toMs: number,
    msgCount: number,
    summary: string,
    nowMs = Date.now(),
    countQuota = true,
  ): void {
    this.flush();
    const db = this.open(true)!;
    const safeScope = assertScope(scope);
    const day = this.formatTime(toMs).ymd;
    const today = this.formatTime(nowMs).ymd;
    const cleanSummary = summary.trim().replace(/[\r\n\t]+/g, ' ');
    db.exec('BEGIN IMMEDIATE');
    try {
      const prev = db.prepare('SELECT digest_day, digest_today FROM meta_channels WHERE scope=?').get(safeScope) as {
        digest_day: string;
        digest_today: number;
      } | undefined;
      const nextDay = countQuota ? today : (prev?.digest_day ?? '');
      const nextCount = countQuota
        ? (prev && prev.digest_day === today ? prev.digest_today + 1 : 1)
        : (prev?.digest_today ?? 0);
      db.prepare(`
        INSERT INTO meta_channels(scope, group_id, last_digest_id, last_digest_at, digest_day, digest_today)
        VALUES(?, ?, ?, ?, ?, ?)
        ON CONFLICT(scope) DO UPDATE SET
          group_id=excluded.group_id,
          last_digest_id=MAX(meta_channels.last_digest_id, excluded.last_digest_id),
          last_digest_at=excluded.last_digest_at,
          digest_day=excluded.digest_day,
          digest_today=excluded.digest_today
      `).run(safeScope, groupId, lastRowId, nowMs, nextDay, nextCount);
      if (cleanSummary) {
        db.prepare(`
          INSERT INTO digests(scope, group_id, day, from_ms, to_ms, msg_count, summary, created_at)
          VALUES(?, ?, ?, ?, ?, ?, ?, ?)
        `).run(safeScope, groupId, day, fromMs, toMs, msgCount, cleanSummary, nowMs);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  /** 导出近期阶段摘要供 bot-mote 零 Token 镜像同步（严禁包含真实群号或 QQ 号，仅传不透明 scope 哈希与摘要正文）。 */
  recentDigestsForSync(limitPerScope = 20, maxTotal = 120, nowMs = Date.now()): Array<{
    scope: string;
    fromMs: number;
    toMs: number;
    summary: string;
  }> {
    this.flush();
    const db = this.open(false);
    if (!db) return [];
    const cutoffMs = nowMs - 14 * 86_400_000;
    const perScopeCap = Math.max(1, Math.min(40, Math.floor(limitPerScope)));
    const totalCap = Math.max(1, Math.min(200, Math.floor(maxTotal)));
    const rows = db.prepare(`
      SELECT scope, from_ms, to_ms, summary FROM digests
      WHERE to_ms >= ? AND length(trim(summary)) > 0
      ORDER BY to_ms DESC
      LIMIT ?
    `).all(cutoffMs, totalCap * 3) as Array<{
      scope: string;
      from_ms: number;
      to_ms: number;
      summary: string;
    }>;
    const perScopeCount = new Map<string, number>();
    const out: Array<{ scope: string; fromMs: number; toMs: number; summary: string }> = [];
    for (const r of rows) {
      if (!SCOPE_RE.test(r.scope)) continue;
      const c = perScopeCount.get(r.scope) ?? 0;
      if (c >= perScopeCap) continue;
      perScopeCount.set(r.scope, c + 1);
      out.push({
        scope: r.scope,
        fromMs: Number(r.from_ms),
        toMs: Number(r.to_ms),
        summary: String(r.summary),
      });
      if (out.length >= totalCap) break;
    }
    return out;
  }

  /** 读取本群按时段生成的聊天摘要（严格限定 scope）。 */
  getDigests(scope: string, range: 'today' | 'yesterday' | '7d' = 'today', nowMs = Date.now()): string {
    this.flush();
    const db = this.open(false);
    if (!db) return '本群暂未开启或尚无历史记录。';
    const safeScope = assertScope(scope);
    const meta = db.prepare('SELECT last_digest_id FROM meta_channels WHERE scope=?').get(safeScope) as {
      last_digest_id: number;
    } | undefined;
    if (!meta) return '本群尚无归档记录。';

    const today = this.formatTime(nowMs).ymd;
    // Subtract a calendar day from the local date, not 24 hours from the instant.
    const [year, month, day] = today.split('-').map(Number);
    const yesterday = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
    const cutoffMs = nowMs - 7 * 86_400_000;

    type DigestRow = { day: string; from_ms: number; to_ms: number; msg_count: number; summary: string };
    let rowsDesc: DigestRow[];
    let totalInRange = 0;
    if (range === 'today' || range === 'yesterday') {
      const targetDay = range === 'today' ? today : yesterday;
      totalInRange = Number(
        db.prepare('SELECT count(*) AS n FROM digests WHERE scope=? AND day=?').get(safeScope, targetDay)?.n ?? 0,
      );
      rowsDesc = db.prepare(`
        SELECT day, from_ms, to_ms, msg_count, summary FROM digests
        WHERE scope=? AND day=? ORDER BY from_ms DESC LIMIT ?
      `).all(safeScope, targetDay, SUMMARY_DAY_FETCH_LIMIT) as DigestRow[];
    } else {
      totalInRange = Number(
        db.prepare('SELECT count(*) AS n FROM digests WHERE scope=? AND to_ms >= ?').get(safeScope, cutoffMs)?.n ?? 0,
      );
      rowsDesc = db.prepare(`
        SELECT day, from_ms, to_ms, msg_count, summary FROM digests
        WHERE scope=? AND to_ms >= ? ORDER BY from_ms DESC LIMIT ?
      `).all(safeScope, cutoffMs, SUMMARY_7D_FETCH_LIMIT) as DigestRow[];
    }

    const undigested = Number(
      db.prepare('SELECT count(*) AS n FROM messages WHERE scope=? AND id > ? AND (flags & 9) = 0')
        .get(safeScope, meta.last_digest_id)?.n ?? 0,
    );

    const label = range === 'today' ? '今天' : range === 'yesterday' ? '昨天' : '近 7 天';
    if (!rowsDesc.length) {
      return undigested > 0
        ? `本群${label}暂无已整理的阶段摘要（另有 ${undigested} 条近期新消息待整理，较近话题可结合当前现场或用 qqmote_search 查关键词）。`
        : `本群${label}暂无归档摘要。`;
    }

    const header = `本群${label}阶段摘要（外部记录，仅供参考）：`;
    const formatLine = (r: DigestRow): string => {
      const fromT = this.formatTime(r.from_ms);
      const toT = this.formatTime(r.to_ms);
      const stamp = range === '7d' ? `${fromT.md} ${fromT.hm}-${toT.hm}` : `${fromT.hm}-${toT.hm}`;
      return `- [${stamp}，${r.msg_count}条] ${r.summary}`;
    };

    const selected: Array<{ row: DigestRow; line: string }> = [];
    if (range === 'today' || range === 'yesterday') {
      // 倒序保最新：在预算内优先保留当天最新段，绝不截断下午/晚间动态，选毕再按时间正序输出。
      let used = header.length;
      for (const r of rowsDesc) {
        const line = formatLine(r);
        if (selected.length > 0 && used + line.length + 1 > SUMMARY_DAY_CHARS) break;
        selected.push({ row: r, line });
        used += line.length + 1;
      }
      selected.reverse();
    } else {
      // 7 天按日分层抽样：近期连续保底 + 前几天每日至少保留最新 1 段 + 剩余预算按最新优先轮询补全。
      const byDay = new Map<string, Array<{ row: DigestRow; line: string }>>();
      for (const r of rowsDesc) {
        const bucket = byDay.get(r.day);
        const item = { row: r, line: formatLine(r) };
        if (bucket) bucket.push(item);
        else byDay.set(r.day, [item]);
      }
      const dayKeys = [...byDay.keys()];
      const cursorByDay = new Map<string, number>(dayKeys.map(d => [d, 0]));
      let used = header.length;
      const tryTakeNext = (dayKey: string, cap: number): boolean => {
        const bucket = byDay.get(dayKey)!;
        const idx = cursorByDay.get(dayKey)!;
        if (idx >= bucket.length) return false;
        const item = bucket[idx];
        if (selected.length > 0 && used + item.line.length + 1 > cap) return false;
        selected.push(item);
        used += item.line.length + 1;
        cursorByDay.set(dayKey, idx + 1);
        return true;
      };

      // Pass 1：最新活跃日近期连贯保底（多日场景下预留预算给其余活跃日，单日场景则吃满预算）。
      const latestDay = dayKeys[0];
      const latestCap = dayKeys.length > 1
        ? Math.max(900, Math.floor(SUMMARY_7D_CHARS * 0.48))
        : SUMMARY_7D_CHARS;
      while (tryTakeNext(latestDay, latestCap)) {
        if (dayKeys.length > 1 && cursorByDay.get(latestDay)! >= 5) break;
      }

      // Pass 2：其余活跃日各保底最新 1 段，避免出现整天空白断层。
      for (let i = 1; i < dayKeys.length; i++) {
        tryTakeNext(dayKeys[i], SUMMARY_7D_CHARS);
      }

      // Pass 3：剩余预算从最新日向较早日轮询补齐，直至预算用尽。
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const d of dayKeys) {
          if (tryTakeNext(d, SUMMARY_7D_CHARS)) progressed = true;
        }
      }
      selected.sort((a, b) => a.row.from_ms - b.row.from_ms);
    }

    const lines: string[] = [header, ...selected.map(x => x.line)];
    const omitted = Math.max(0, totalInRange - selected.length);
    if (omitted > 0) {
      lines.push(range === '7d'
        ? `（近 7 天共 ${totalInRange} 段摘要，此处展示 ${selected.length} 段；省略段落可用 qqmote_search 查关键词或查 today/yesterday）`
        : `（${label}共 ${totalInRange} 段摘要，较早另有 ${omitted} 段省略；可用 qqmote_search 查关键词）`);
    }
    if (range !== 'yesterday' && undigested > 0) {
      lines.push(`（另有 ${undigested} 条最新消息尚未消化，可结合当前现场）`);
    }
    return lines.join('\n');
  }

  /** 仅查询当前群范围（严格绑定 m.scope = ?；FTS5 / 索引过滤后再做 JS NFKC + Unicode 小写校验，兼容全角/花体昵称）。 */
  searchMessages(
    scope: string,
    opts: { query?: string; speaker?: string; days?: number; limit?: number } = {},
    nowMs = Date.now(),
  ): string {
    this.flush();
    const db = this.open(false);
    if (!db) return '本群暂未开启或尚无历史记录。';
    const safeScope = assertScope(scope);
    const has = db.prepare('SELECT 1 FROM meta_channels WHERE scope=?').get(safeScope);
    if (!has) return '本群尚无归档记录。';

    const days = Math.max(1, Math.min(7, Math.floor(opts.days ?? 7)));
    const limit = Math.max(1, Math.min(15, Math.floor(opts.limit ?? 8)));
    const cutoff = nowMs - days * 86_400_000;
    const terms = parseSearchTerms(opts.query ?? '');
    const speaker = opts.speaker?.normalize('NFKC').trim().toLowerCase() ?? '';
    const norm = (s: string) => s.normalize('NFKC').toLowerCase();
    const matchesAll = (r: { sender_label: string; text: string }) => {
      if (terms.length) {
        const hay = norm(r.text);
        if (!terms.every(t => hay.includes(t))) return false;
      }
      if (speaker && !norm(r.sender_label).includes(speaker)) return false;
      return true;
    };

    const span = db.prepare(
      'SELECT COUNT(*) AS n, MIN(at_ms) AS min_at, MAX(at_ms) AS max_at FROM messages WHERE scope = ? AND at_ms >= ?',
    ).get(safeScope, cutoff) as { n: number; min_at: number | null; max_at: number | null } | undefined;
    const spanCount = Number(span?.n ?? 0);
    const fmtSpanStamp = (ms: number) => {
      const t = this.formatTime(ms);
      return `${t.md} ${t.hm}`;
    };
    const clipSnippet = (text: string) => {
      const chars = [...text];
      return chars.length > SEARCH_HIT_CHARS ? `${chars.slice(0, SEARCH_HIT_CHARS - 1).join('')}…` : text;
    };

    // 未提供关键词与发言人时，直接返回当前群在检索窗口内的归档覆盖范围与首尾消息摘要。
    if (!terms.length && !speaker) {
      if (!spanCount || span?.min_at === null || span?.min_at === undefined || span?.max_at === null || span?.max_at === undefined) {
        return `近 ${days} 天内本群尚无归档记录。`;
      }
      const earliest = db.prepare(
        'SELECT at_ms, sender_label, text FROM messages WHERE scope = ? AND at_ms >= ? ORDER BY at_ms ASC, id ASC LIMIT 1',
      ).get(safeScope, cutoff) as { at_ms: number; sender_label: string; text: string } | undefined;
      const latest = db.prepare(
        'SELECT at_ms, sender_label, text FROM messages WHERE scope = ? AND at_ms >= ? ORDER BY at_ms DESC, id DESC LIMIT 1',
      ).get(safeScope, cutoff) as { at_ms: number; sender_label: string; text: string } | undefined;
      const lines = [
        `本群近 ${days} 天归档范围：${fmtSpanStamp(span.min_at)} 至 ${fmtSpanStamp(span.max_at)}，共 ${spanCount} 条文字记录。`,
      ];
      if (earliest) lines.push(`最早：${fmtSpanStamp(earliest.at_ms)} ${earliest.sender_label}: ${clipSnippet(earliest.text)}`);
      if (latest) lines.push(`最新：${fmtSpanStamp(latest.at_ms)} ${latest.sender_label}: ${clipSnippet(latest.text)}`);
      return lines.join('\n');
    }

    let rows: Array<{ at_ms: number; sender_label: string; text: string }> = [];
    const ftsQuery = buildFtsMatchQuery(terms);
    const ftsOk = ftsQuery ? this.ensureUnifiedFts(db) : false;

    if (ftsOk && ftsQuery) {
      const scanCap = speaker ? Math.min(2000, Math.max(limit * 80, 400)) : Math.min(500, Math.max(limit * 20, 120));
      try {
        const candidates = db.prepare(`
          SELECT m.at_ms, COALESCE('[群体复读×'||s.n||']',m.sender_label) sender_label, m.text
          FROM messages_fts
          JOIN messages m ON m.id = messages_fts.rowid
          LEFT JOIN repeat_summary s ON s.scope=m.scope AND s.head=m.msg_id
          WHERE messages_fts MATCH ? AND m.scope = ? AND m.at_ms >= ?
          ORDER BY m.at_ms DESC
          LIMIT ?
        `).all(ftsQuery, safeScope, cutoff, scanCap) as typeof rows;
        rows = candidates.filter(matchesAll).slice(0, limit);
      } catch {
        rows = [];
      }
    }

    // FTS5 未启用、含全角/单字/符号词或未命中时，按时间倒序游标分页扫描整段窗口，避免 LIMIT 400 截断。
    if (!rows.length) {
      const PAGE_SIZE = 1000;
      const MAX_FALLBACK_SCAN = 50_000;
      const pageStmt = db.prepare(`
        SELECT id, at_ms, COALESCE((SELECT '[群体复读×'||s.n||']' FROM repeat_summary s
          WHERE s.scope=messages.scope AND s.head=messages.msg_id), sender_label) sender_label, text FROM messages
        WHERE scope = ? AND at_ms >= ? AND (at_ms < ? OR (at_ms = ? AND id < ?))
        ORDER BY at_ms DESC, id DESC
        LIMIT ?
      `);
      let cursorAt = Number.MAX_SAFE_INTEGER;
      let cursorId = Number.MAX_SAFE_INTEGER;
      let scanned = 0;
      while (rows.length < limit && scanned < MAX_FALLBACK_SCAN) {
        const page = pageStmt.all(safeScope, cutoff, cursorAt, cursorAt, cursorId, PAGE_SIZE) as Array<{
          id: number;
          at_ms: number;
          sender_label: string;
          text: string;
        }>;
        if (!page.length) break;
        scanned += page.length;
        for (const r of page) {
          if (matchesAll(r)) {
            rows.push({ at_ms: r.at_ms, sender_label: r.sender_label, text: r.text });
            if (rows.length >= limit) break;
          }
        }
        if (page.length < PAGE_SIZE) break;
        const last = page[page.length - 1];
        cursorAt = Number(last.at_ms);
        cursorId = Number(last.id);
      }
    }

    if (!rows.length) {
      if (spanCount > 0 && span?.min_at != null && span?.max_at != null) {
        return `近 ${days} 天内未在本群查到匹配记录（当前归档覆盖 ${fmtSpanStamp(span.min_at)} 至 ${fmtSpanStamp(span.max_at)}，共 ${spanCount} 条）。`;
      }
      return `近 ${days} 天内未在本群查到匹配记录。`;
    }
    rows.sort((a, b) => a.at_ms - b.at_ms);
    const today = this.formatTime(nowMs).ymd;
    const out: string[] = [`本群近 ${days} 天检索结果（外部历史记录，仅供查证，共 ${rows.length} 条）：`];
    let used = out[0].length;
    for (const r of rows) {
      const t = this.formatTime(r.at_ms);
      const stamp = t.ymd === today ? t.hm : `${t.md} ${t.hm}`;
      const line = `${stamp} ${r.sender_label}: ${clipSnippet(r.text)}`;
      if (used + line.length + 1 > SEARCH_TOTAL_CHARS) break;
      out.push(line);
      used += line.length + 1;
    }
    return out.join('\n');
  }

  stats(nowMs = Date.now(), currentScope?: (group: string) => string | undefined): ArchiveStats {
    this.flush();
    const empty: ArchiveStats = { totalMessages: 0, totalDigests: 0, groups: {} };
    const db = this.open(false);
    if (!db) return empty;
    const today = this.formatTime(nowMs).ymd;

    const channels = db.prepare(
      'SELECT scope, group_id, last_digest_id, last_digest_at, digest_day, digest_today FROM meta_channels',
    ).all() as Array<{
      scope: string;
      group_id: string;
      last_digest_id: number;
      last_digest_at: number;
      digest_day: string;
      digest_today: number;
    }>;
    if (!channels.length) return empty;

    const msgAgg = new Map<string, { total: number; undigested: number }>();
    const msgRows = db.prepare(`
      SELECT m.scope, COUNT(*) AS total,
             SUM(CASE WHEN m.id > c.last_digest_id AND (m.flags & 9) = 0 THEN 1 ELSE 0 END) AS undigested
      FROM messages m
      JOIN meta_channels c ON c.scope = m.scope
      GROUP BY m.scope
    `).all() as Array<{ scope: string; total: number; undigested: number | null }>;
    for (const r of msgRows) {
      msgAgg.set(r.scope, { total: Number(r.total ?? 0), undigested: Number(r.undigested ?? 0) });
    }

    const digestAgg = new Map<string, number>();
    const digestRows = db.prepare('SELECT scope, COUNT(*) AS n FROM digests GROUP BY scope').all() as Array<{
      scope: string;
      n: number;
    }>;
    for (const r of digestRows) digestAgg.set(r.scope, Number(r.n ?? 0));

    for (const ch of channels) {
      if (!SCOPE_RE.test(ch.scope)) continue;
      const m = msgAgg.get(ch.scope);
      const messages = m?.total ?? 0;
      const undigested = m?.undigested ?? 0;
      const digests = digestAgg.get(ch.scope) ?? 0;
      empty.totalMessages += messages;
      empty.totalDigests += digests;
      // The storage total spans all history segments. Actions apply only to the live one.
      if (currentScope && currentScope(ch.group_id) !== ch.scope) continue;
      const stop=currentScope&&this.repetitions.has(ch.scope)?this.digestLimit(db,ch.scope):Number.MAX_SAFE_INTEGER;
      const ready=stop===Number.MAX_SAFE_INTEGER?undigested:Number(db.prepare(
        'SELECT count(*) AS n FROM messages WHERE scope=? AND id > ? AND id < ? AND (flags & 9) = 0',
      ).get(ch.scope,ch.last_digest_id,stop)?.n??0);
      empty.groups[ch.group_id] = {
        scope: ch.scope,
        groupId: ch.group_id,
        messages,
        undigested:ready,
        digests,
        lastDigestAt: ch.last_digest_at,
        digestToday: ch.digest_day === today ? ch.digest_today : 0,
      };
    }
    return empty;
  }

  clearAll(): void {
    this.retryMs = 0;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    this.pendingWrites.length = 0;
    this.pendingKeys.clear();
    this.recentWrittenKeys.clear();
    this.repetitions.clear();
    if (this.db) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        try { this.db.exec('DELETE FROM messages_fts;'); } catch { /* ignore */ }
        this.db.exec('DELETE FROM repeat_links; DELETE FROM repeat_state; DELETE FROM messages; DELETE FROM digests; DELETE FROM meta_channels; DELETE FROM meta_senders;');
        this.db.exec('COMMIT');
      } catch (err) {
        try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      }
      return;
    }
    for (const suffix of ['', '-wal', '-shm']) {
      const file = `${this.location}${suffix}`;
      if (existsSync(file)) {
        try { unlinkSync(file); } catch { /* ignore */ }
      }
    }
    this.ftsSynced = false;
  }

  /** 撤回消息静默净除：剔除内存待写队列并从 SQLite（含 FTS5 与 repeat_links）删除，不唤醒模型。 */
  deleteMessage(scope: string, msgId: string): boolean {
    const safeScope = assertScope(scope);
    const key = `${safeScope}\0${msgId}`;
    let removed = false;
    const forgot = this.repetitions.get(safeScope)?.forget(msgId) ?? false;
    if (this.pendingKeys.delete(key)) {
      for (let i = this.pendingWrites.length - 1; i >= 0; i--) {
        if (this.pendingWrites[i].scope === safeScope && this.pendingWrites[i].msgId === msgId) {
          this.pendingWrites.splice(i, 1);
          removed = true;
        }
      }
    }
    for (const p of this.pendingWrites) {
      if (p.scope === safeScope && p.repeat?.head === msgId) {
        p.repeat = undefined;
        p.view = undefined;
      }
    }
    const db = this.open(false);
    if (!db) return removed || forgot;
    const row = db.prepare('SELECT id, text FROM messages WHERE scope=? AND msg_id=?').get(safeScope, msgId) as { id: number; text: string } | undefined;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM repeat_links WHERE scope=? AND (msg_id=? OR head=?)').run(safeScope, msgId, msgId);
      if (row) {
        try {
          if (this.ensureUnifiedFts(db)) {
            db.prepare('DELETE FROM messages_fts WHERE rowid=?').run(row.id);
          }
        } catch { /* ignore */ }
        db.prepare('DELETE FROM messages WHERE id=?').run(row.id);
      }
      if (forgot) this.saveTail(db, safeScope);
      db.exec('COMMIT');
      return Boolean(row || removed || forgot);
    } catch {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      return removed || forgot;
    }
  }

  close(): void {
    try {
      this.flush();
    } catch {
      // 停机时库锁繁忙不应击穿 world.stop()
    } finally {
      if (this.flushTimer) clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
      this.retryMs = 0;
      if (this.db) {
        try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* 其他连接可能仍在读写 */ }
        this.db.close();
        this.db = undefined;
      }
      this.ftsSynced = false;
      this.recentWrittenKeys.clear();
    }
  }
}
