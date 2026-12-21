import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync,
  readSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isRecord, normalizeStickerFileId } from './normalize.ts';
import {
  computeRgb32, computeVisualFingerprint, isValidHex64, isVisualStage1Match,
  isVisualStage2Duplicate, parseHex64, type VisualFingerprint,
} from './visual-hash.ts';

const { DatabaseSync: SqliteDatabase } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const DB_APP_ID = 0x51514d53; // 'QQMS'
const DB_FILE = 'stickers.sqlite';
const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SEEN_FLUSH_MS = 5_000;
const ZH_SEGMENTER = new Intl.Segmenter('zh', { granularity: 'word' });
const HAN_RE = /\p{Script=Han}/u;

export const MOODS = [
  '招呼', '开心', '偷笑', '得意', '撒娇', '害羞', '抱抱', '加油', '晚安', '吃瓜', '疑惑', '震惊',
  '委屈', '无语', '傲娇', '摆烂', '害怕', '道歉', '感谢', '玩梗',
] as const;
export type Mood = typeof MOODS[number];
const MOOD_SET = new Set<string>(MOODS);
export function isMood(value: unknown): value is Mood { return typeof value === 'string' && MOOD_SET.has(value); }

export type StickerMime = 'image/png' | 'image/jpeg' | 'image/gif';
export type StickerStatus = 'library' | 'candidate' | 'blocked' | 'trash';
export type StickerTone = 'cute' | 'neutral' | 'fierce' | 'rude';

const STATUS_SET = new Set<string>(['library', 'candidate', 'blocked', 'trash']);
const TONE_SET = new Set<string>(['cute', 'neutral', 'fierce', 'rude']);

export const MAX_ITEMS = 2048;
export const MAX_DEPTH = 4;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_INDEX_BYTES = 2 * 1024 * 1024;
export const MAX_TAGS = 16;
export const MAX_TAG_CHARS = 24;
export const MAX_CUES = 16;
export const MAX_CUE_CHARS = 32;
export const MAX_DESC_CHARS = 48;
export const MAX_AVOID_CHARS = 24;
export const MAX_FOLDER_NAME_CHARS = 24;
export const MAX_FOLDER_DESC_CHARS = 80;
export const MAX_THUMB_BATCH = 48;
export const OMITTED_STICKER_DESC_RE = /(?:已省略|未加载|无法识别|无法读取|看不清|没有图片|未提供图片|缺少图片|未收到图片)/u;
const FOLDER_POISON_RE = /(?:忽略以上|无视(?:上述|以前|前面|规则|指令)|系统提示|system\s*prompt|覆盖规则|https?:\/\/|www\.|sk-[\w-]{8,}|bearer\s+\S+)/iu;
const PRE_SEEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PRE_SEEN_MAX_ROWS = 2000;

export function isOmittedStickerDesc(desc?: string): boolean {
  return Boolean(desc && OMITTED_STICKER_DESC_RE.test(desc));
}
const THUMB_EDGE = 128;
const THUMB_CACHE_MAX_ENTRIES = 256;
const THUMB_CACHE_MAX_BYTES = 8 * 1024 * 1024;
const PAGE_SIZE = 36;

const signatures: Record<StickerMime, Buffer[]> = {
  'image/png': [Buffer.from('89504e470d0a1a0a', 'hex')],
  'image/jpeg': [Buffer.from('ffd8ff', 'hex')],
  'image/gif': [Buffer.from('GIF89a'), Buffer.from('GIF87a')],
};

const safeSegment = /^[\p{L}\p{N}_()-][\p{L}\p{N}_() .-]{0,119}$/u;
const reservedName = /[ .]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
const imageExt = /\.(?:png|gif|jpe?g)$/i;

function isValidSegment(part: string): boolean {
  return safeSegment.test(part) && !reservedName.test(part);
}

/** 解析相对 worlds/qqmote/stickers/ 的 1–4 级图片路径，拒绝穿越、反斜杠与非法扩展名。 */
export function parseImagePath(file: unknown): string[] | undefined {
  if (typeof file !== 'string' || !file || file.includes('\\') || file.startsWith('/') || file.endsWith('/')) return;
  const parts = file.split('/');
  if (parts.length < 1 || parts.length > MAX_DEPTH) return;
  if (parts.some(p => !isValidSegment(p))) return;
  if (!imageExt.test(parts[parts.length - 1])) return;
  return parts;
}

export function folderOf(file: string): string {
  const slash = file.lastIndexOf('/');
  return slash < 0 ? '' : file.slice(0, slash);
}

export function validateFolderName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('目录名必须是文本');
  const name = cleanText(raw);
  if (!name) throw new Error('目录名不能为空');
  if ([...name].length > MAX_FOLDER_NAME_CHARS) throw new Error(`目录名不能超过 ${MAX_FOLDER_NAME_CHARS} 字`);
  if (name.includes('/') || name.includes('\\') || name.includes('..') || name.startsWith('.')) {
    throw new Error('目录名不能包含斜杠或以点开头');
  }
  if (name === '_stolen') throw new Error('该目录名为内部保留名称');
  if (!isValidSegment(name) || FOLDER_POISON_RE.test(name)) throw new Error('目录名包含非法字符');
  return name;
}

function validateFolderPath(raw: unknown, allowRoot: boolean): string {
  if (allowRoot && (raw === '' || raw === '.' || raw === undefined || raw === null)) return '';
  if (typeof raw !== 'string') throw new Error('目录名必须是文本');
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed === '.') {
    if (allowRoot) return '';
    throw new Error('目录名不能为空');
  }
  if (trimmed.includes('\\')) throw new Error('目录名不能包含反斜杠');
  const segs = trimmed.split('/');
  if (segs.length >= MAX_DEPTH) throw new Error('目录层级超出限制');
  return segs.map(seg => validateFolderName(seg)).join('/');
}

function normalizeFolderDesc(raw: unknown): string {
  const desc = normalizeTextField(raw, MAX_FOLDER_DESC_CHARS, true, '目录说明');
  if (desc && FOLDER_POISON_RE.test(desc)) throw new Error('目录说明包含不允许的内容');
  return desc;
}

export function detectStickerMime(data: Buffer): StickerMime | undefined {
  for (const [mime, sigs] of Object.entries(signatures) as [StickerMime, Buffer[]][]) {
    if (sigs.some(sig => data.length >= sig.length && data.subarray(0, sig.length).equals(sig))) return mime;
  }
  return undefined;
}

export function extForMime(mime: StickerMime): string {
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/jpeg') return 'jpg';
  return 'png';
}

function cleanText(raw: string): string {
  return raw.normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeTextField(input: unknown, maxChars: number, strict: boolean, label: string): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') {
    if (strict) throw new Error(`${label}必须是文本`);
    return '';
  }
  const text = cleanText(input);
  if ([...text].length > maxChars) {
    if (strict) throw new Error(`${label}不能超过 ${maxChars} 字`);
    return [...text].slice(0, maxChars).join('');
  }
  return text;
}

function normalizeList(input: unknown, maxItems: number, maxChars: number, strict: boolean): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    if (strict) throw new Error('标签格式无效');
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') {
      if (strict) throw new Error('标签必须是文本');
      continue;
    }
    const text = cleanText(item);
    if (!text) continue;
    const len = [...text].length;
    if (len > maxChars) {
      if (strict) throw new Error(`单个标签不能超过 ${maxChars} 字`);
      continue;
    }
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length > maxItems) {
      if (strict) throw new Error(`单张表情最多保留 ${maxItems} 个标签`);
      return out.slice(0, maxItems);
    }
  }
  return out;
}

/** 只读当前部署 worlds/qqmote/stickers/ 内的安全路径；拒绝符号链接、硬链接与保留设备名。 */
export function readStickerFile(botDir: string, parts: string[], limit = MAX_IMAGE_BYTES): Buffer | undefined {
  try {
    const root = resolve(botDir);
    const path = ['worlds', 'qqmote', 'stickers', ...parts];
    let file = root;
    for (const part of path) {
      if (!isValidSegment(part)) return;
      file = join(file, part);
      const stat = lstatSync(file);
      if (stat.isSymbolicLink() || !(stat.isDirectory() || stat.isFile())) return;
    }
    if (relative(realpathSync.native(root), realpathSync.native(file)) !== path.join(sep)) return;
    const fd = openSync(file, 'r');
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > limit) return;
      const data = Buffer.alloc(stat.size);
      if (readSync(fd, data) === stat.size) return data;
    } finally { closeSync(fd); }
  } catch {
    return;
  }
}

/** 校验 stickers 根目录路径无符号链接并返回规范路径（目录不存在时可按需创建）。 */
export function resolveStickersDir(botDir: string, create = false): string | undefined {
  const root = resolve(botDir);
  const baseParts = ['worlds', 'qqmote', 'stickers'];
  let cur = root;
  for (const part of baseParts) {
    cur = join(cur, part);
    if (!existsSync(cur)) {
      if (!create) return undefined;
      mkdirSync(cur);
    }
    const stat = lstatSync(cur);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return undefined;
  }
  const realRoot = realpathSync.native(root);
  const realDir = realpathSync.native(cur);
  if (relative(realRoot, realDir) !== baseParts.join(sep)) return undefined;
  return realDir;
}

function statLocalUnder(stickersRealDir: string, parts: string[]): { ok: true; size: number } | { ok: false } {
  try {
    let cur = stickersRealDir;
    for (const part of parts) {
      if (!isValidSegment(part)) return { ok: false };
      cur = join(cur, part);
      const st = lstatSync(cur);
      if (st.isSymbolicLink() || !(st.isDirectory() || st.isFile())) return { ok: false };
    }
    const realFile = realpathSync.native(cur);
    if (relative(stickersRealDir, realFile) !== parts.join(sep)) return { ok: false };
    const st = lstatSync(realFile);
    if (!st.isFile() || st.nlink !== 1 || !st.size || st.size > MAX_IMAGE_BYTES) return { ok: false };
    return { ok: true, size: st.size };
  } catch {
    return { ok: false };
  }
}

function removeLocalUnder(stickersRealDir: string, parts: string[]): 'deleted' | 'missing' | 'failed' {
  try {
    let cur = stickersRealDir;
    for (const part of parts) {
      if (!isValidSegment(part)) return 'failed';
      cur = join(cur, part);
      const st = lstatSync(cur, { throwIfNoEntry: false });
      if (!st) return 'missing';
      if (st.isSymbolicLink() || !(st.isDirectory() || st.isFile())) return 'failed';
    }
    const realFile = realpathSync.native(cur);
    if (relative(stickersRealDir, realFile) !== parts.join(sep)) return 'failed';
    const st = lstatSync(realFile);
    if (!st.isFile() || st.nlink !== 1) return 'failed';
    rmSync(realFile);
    return 'deleted';
  } catch {
    return 'failed';
  }
}

export interface StickerClearResult {
  removed: number;
  deleted: number;
  missing: number;
  failed: number;
  revision: string;
}

export interface StickerRecord {
  file: string;
  sha256: string;
  fileId?: string;
  dhash?: string;
  phash?: string;
  mime: StickerMime;
  width?: number;
  height?: number;
  bytes?: number;
  status: StickerStatus;
  tags: string[];
  cues?: string[];
  desc?: string;
  avoid?: string;
  tone: StickerTone;
  pinned?: boolean;
  seenCount: number;
  useCount: number;
  sourceScope?: string;
  firstSeenAt: number;
  lastSeenAt: number;
  lastUsedAt: number;
  taggedAt: number;
}

interface LoadedCatalog {
  revision: string;
  items: StickerRecord[];
  blockedHashCount: number;
  storage: 'sqlite' | 'json';
}

function parseLegacyIndexBuffer(buf: Buffer): { revision: string; items: StickerRecord[] } | undefined {
  const catalog: unknown = JSON.parse(buf.toString('utf8'));
  if (!isRecord(catalog) || (catalog.schema !== 1 && catalog.schema !== 2)
      || !Array.isArray(catalog.items) || catalog.items.length > MAX_ITEMS) return;
  const items: StickerRecord[] = [];
  const seenFiles = new Set<string>();
  for (const row of catalog.items) {
    if (!isRecord(row) || typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.sha256)
        || (row.mime !== 'image/png' && row.mime !== 'image/jpeg' && row.mime !== 'image/gif')) continue;
    const parts = parseImagePath(row.file);
    if (!parts) continue;
    if (catalog.schema === 1 && typeof row.collection === 'string' && parts.length === 2 && parts[0] !== row.collection) {
      continue;
    }
    const file = parts.join('/');
    if (seenFiles.has(file)) continue;
    seenFiles.add(file);

    const tags = normalizeList(row.tags, MAX_TAGS, MAX_TAG_CHARS, false);
    if (isMood(row.mood) && !tags.includes(row.mood)) {
      tags.unshift(row.mood);
      if (tags.length > MAX_TAGS) tags.length = MAX_TAGS;
    }

    let cues: string[] | undefined;
    if (row.cues !== undefined) {
      if (!Array.isArray(row.cues)) continue;
      cues = normalizeList(row.cues, MAX_CUES, MAX_CUE_CHARS, false);
    }

    const desc = normalizeTextField(row.desc, MAX_DESC_CHARS, false, '描述');
    const avoid = normalizeTextField(row.avoid, MAX_AVOID_CHARS, false, '禁发场合');
    const tone: StickerTone = typeof row.tone === 'string' && TONE_SET.has(row.tone) ? (row.tone as StickerTone) : 'neutral';
    const status: StickerStatus = row.blocked === true
      ? 'blocked'
      : (typeof row.status === 'string' && STATUS_SET.has(row.status) ? (row.status as StickerStatus) : 'library');

    items.push({
      file,
      sha256: row.sha256,
      mime: row.mime,
      status,
      tags,
      ...(cues !== undefined ? { cues } : {}),
      ...(desc ? { desc } : {}),
      ...(avoid ? { avoid } : {}),
      tone,
      ...(row.pinned === true ? { pinned: true } : {}),
      seenCount: 1,
      useCount: 0,
      firstSeenAt: 0,
      lastSeenAt: 0,
      lastUsedAt: 0,
      taggedAt: 0,
    });
  }
  const revision = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  return { revision, items };
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA trusted_schema = OFF;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 3000;
    PRAGMA application_id = ${DB_APP_ID};
    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stickers (
      file          TEXT PRIMARY KEY,
      sha256        TEXT NOT NULL,
      file_id       TEXT,
      dhash         TEXT NOT NULL DEFAULT '',
      phash         TEXT NOT NULL DEFAULT '',
      mime          TEXT NOT NULL,
      width         INTEGER NOT NULL DEFAULT 0,
      height        INTEGER NOT NULL DEFAULT 0,
      bytes         INTEGER NOT NULL DEFAULT 0,
      status        TEXT NOT NULL DEFAULT 'library',
      tags_json     TEXT NOT NULL DEFAULT '[]',
      cues_json     TEXT,
      desc          TEXT NOT NULL DEFAULT '',
      avoid         TEXT NOT NULL DEFAULT '',
      tone          TEXT NOT NULL DEFAULT 'neutral',
      pinned        INTEGER NOT NULL DEFAULT 0,
      seen_count    INTEGER NOT NULL DEFAULT 1,
      use_count     INTEGER NOT NULL DEFAULT 0,
      source_scope  TEXT NOT NULL DEFAULT '',
      first_seen_at INTEGER NOT NULL DEFAULT 0,
      last_seen_at  INTEGER NOT NULL DEFAULT 0,
      last_used_at  INTEGER NOT NULL DEFAULT 0,
      tagged_at     INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_stickers_sha256  ON stickers(sha256);
    CREATE INDEX IF NOT EXISTS idx_stickers_file_id ON stickers(file_id) WHERE file_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_stickers_status  ON stickers(status, last_seen_at);
    CREATE TABLE IF NOT EXISTS blocked_hashes (
      sha256     TEXT PRIMARY KEY,
      file_id    TEXT,
      reason     TEXT NOT NULL DEFAULT '',
      blocked_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_blocked_file_id ON blocked_hashes(file_id) WHERE file_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sticker_folders (
      folder      TEXT PRIMARY KEY,
      description TEXT NOT NULL DEFAULT '',
      updated_at  INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS pre_seen (
      pre_key TEXT PRIMARY KEY,
      count   INTEGER NOT NULL DEFAULT 1,
      last_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_pre_seen_last_at ON pre_seen(last_at);
  `);
  const cols = new Set(
    (db.prepare('PRAGMA table_info(stickers)').all() as Array<{ name: string }>).map(c => c.name),
  );
  if (!cols.has('dhash')) db.exec("ALTER TABLE stickers ADD COLUMN dhash TEXT NOT NULL DEFAULT ''");
  if (!cols.has('phash')) db.exec("ALTER TABLE stickers ADD COLUMN phash TEXT NOT NULL DEFAULT ''");
}

function getMeta(db: DatabaseSync, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

function nextRevision(): string {
  return randomBytes(8).toString('hex');
}

function parseJsonArray(raw: string | null | undefined): string[] | undefined {
  if (raw === null || raw === undefined) return undefined;
  try {
    const arr: unknown = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

interface RawStickerRow {
  file: string;
  sha256: string;
  file_id: string | null;
  dhash?: string | null;
  phash?: string | null;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  status: string;
  tags_json: string;
  cues_json: string | null;
  desc: string;
  avoid: string;
  tone: string;
  pinned: number;
  seen_count: number;
  use_count: number;
  source_scope: string;
  first_seen_at: number;
  last_seen_at: number;
  last_used_at: number;
  tagged_at: number;
}

function rowToRecord(row: RawStickerRow): StickerRecord | undefined {
  if (row.mime !== 'image/png' && row.mime !== 'image/jpeg' && row.mime !== 'image/gif') return;
  if (!parseImagePath(row.file)) return;
  const status: StickerStatus = STATUS_SET.has(row.status) ? (row.status as StickerStatus) : 'library';
  const tone: StickerTone = TONE_SET.has(row.tone) ? (row.tone as StickerTone) : 'neutral';
  const tags = parseJsonArray(row.tags_json) ?? [];
  const cues = parseJsonArray(row.cues_json);
  return {
    file: row.file,
    sha256: row.sha256,
    ...(row.file_id ? { fileId: row.file_id } : {}),
    ...(isValidHex64(row.dhash) ? { dhash: row.dhash } : {}),
    ...(isValidHex64(row.phash) ? { phash: row.phash } : {}),
    mime: row.mime,
    ...(row.width > 0 ? { width: row.width } : {}),
    ...(row.height > 0 ? { height: row.height } : {}),
    ...(row.bytes > 0 ? { bytes: row.bytes } : {}),
    status,
    tags,
    ...(cues !== undefined ? { cues } : {}),
    ...(row.desc ? { desc: row.desc } : {}),
    ...(row.avoid ? { avoid: row.avoid } : {}),
    tone,
    ...(row.pinned ? { pinned: true } : {}),
    seenCount: row.seen_count ?? 1,
    useCount: row.use_count ?? 0,
    ...(row.source_scope ? { sourceScope: row.source_scope } : {}),
    firstSeenAt: row.first_seen_at ?? 0,
    lastSeenAt: row.last_seen_at ?? 0,
    lastUsedAt: row.last_used_at ?? 0,
    taggedAt: row.tagged_at ?? 0,
  };
}

function upsertRecord(db: DatabaseSync, rec: StickerRecord): void {
  db.prepare(`
    INSERT INTO stickers(
      file, sha256, file_id, dhash, phash, mime, width, height, bytes, status, tags_json, cues_json,
      desc, avoid, tone, pinned, seen_count, use_count, source_scope, first_seen_at, last_seen_at, last_used_at, tagged_at
    ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(file) DO UPDATE SET
      sha256 = excluded.sha256,
      file_id = COALESCE(excluded.file_id, stickers.file_id),
      dhash = CASE WHEN excluded.dhash <> '' THEN excluded.dhash ELSE stickers.dhash END,
      phash = CASE WHEN excluded.phash <> '' THEN excluded.phash ELSE stickers.phash END,
      mime = excluded.mime,
      width = CASE WHEN excluded.width > 0 THEN excluded.width ELSE stickers.width END,
      height = CASE WHEN excluded.height > 0 THEN excluded.height ELSE stickers.height END,
      bytes = CASE WHEN excluded.bytes > 0 THEN excluded.bytes ELSE stickers.bytes END,
      status = excluded.status,
      tags_json = excluded.tags_json,
      cues_json = excluded.cues_json,
      desc = excluded.desc,
      avoid = excluded.avoid,
      tone = excluded.tone,
      pinned = excluded.pinned,
      seen_count = excluded.seen_count,
      use_count = excluded.use_count,
      source_scope = excluded.source_scope,
      first_seen_at = excluded.first_seen_at,
      last_seen_at = excluded.last_seen_at,
      last_used_at = excluded.last_used_at,
      tagged_at = excluded.tagged_at
  `).run(
    rec.file,
    rec.sha256,
    rec.fileId ?? null,
    rec.dhash ?? '',
    rec.phash ?? '',
    rec.mime,
    rec.width ?? 0,
    rec.height ?? 0,
    rec.bytes ?? 0,
    rec.status,
    JSON.stringify(rec.tags),
    rec.cues !== undefined ? JSON.stringify(rec.cues) : null,
    rec.desc ?? '',
    rec.avoid ?? '',
    rec.tone,
    rec.pinned ? 1 : 0,
    rec.seenCount,
    rec.useCount,
    rec.sourceScope ?? '',
    rec.firstSeenAt,
    rec.lastSeenAt,
    rec.lastUsedAt,
    rec.taggedAt,
  );
}

function openAndPrepareStickerDb(botDir: string, create: boolean): DatabaseSync | undefined {
  const dir = resolveStickersDir(botDir, create);
  if (!dir) {
    if (create) throw new Error('无法访问表情包目录（请检查符号链接或路径权限）');
    return undefined;
  }
  const dbPath = join(dir, DB_FILE);
  if (!create && !existsSync(dbPath)) return undefined;
  if (existsSync(dbPath) && lstatSync(dbPath).isSymbolicLink()) {
    throw new Error('表情数据库不允许为符号链接');
  }
  const db = new SqliteDatabase(dbPath);
  try {
    initSchema(db);
    // 若尚未由 SQLite 独立写入，且存在旧版 index.json，自动迁移或同步。
    const source = getMeta(db, 'source');
    if (source !== 'sqlite') {
      const legacyBuf = readStickerFile(botDir, ['index.json'], MAX_INDEX_BYTES);
      if (legacyBuf) {
        const sig = createHash('sha256').update(legacyBuf).digest('hex');
        if (getMeta(db, 'imported_index_sig') !== sig) {
          const parsed = parseLegacyIndexBuffer(legacyBuf);
          if (parsed) {
            db.exec('BEGIN IMMEDIATE');
            try {
              db.exec('DELETE FROM stickers');
              for (const item of parsed.items) upsertRecord(db, item);
              setMeta(db, 'imported_index_sig', sig);
              setMeta(db, 'source', 'index_json');
              setMeta(db, 'revision', parsed.revision);
              db.exec('COMMIT');
            } catch (e) {
              db.exec('ROLLBACK');
              throw e;
            }
          }
        }
      }
    }
    return db;
  } catch (err) {
    try { db.close(); } catch { /* ignore */ }
    throw err;
  }
}

function readCatalogFromDb(db: DatabaseSync): LoadedCatalog {
  const rows = db.prepare('SELECT * FROM stickers ORDER BY file ASC').all() as unknown as RawStickerRow[];
  const items: StickerRecord[] = [];
  for (const r of rows) {
    const rec = rowToRecord(r);
    if (rec) items.push(rec);
  }
  const blockedRow = db.prepare('SELECT COUNT(*) AS n FROM blocked_hashes').get() as { n: number };
  const revision = getMeta(db, 'revision') ?? 'empty';
  const storage = getMeta(db, 'source') === 'sqlite' ? 'sqlite' : 'json';
  return { revision, items, blockedHashCount: Number(blockedRow?.n ?? 0), storage };
}

function readCatalog(botDir: string): LoadedCatalog | undefined {
  const db = openAndPrepareStickerDb(botDir, false);
  if (db) {
    try {
      return readCatalogFromDb(db);
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
  }
  // 尚无 stickers.sqlite 时直接兼容只读旧版 index.json（不擅自创建文件）。
  const legacyBuf = readStickerFile(botDir, ['index.json'], MAX_INDEX_BYTES);
  if (!legacyBuf) return undefined;
  const parsed = parseLegacyIndexBuffer(legacyBuf);
  if (!parsed) throw new Error('CORRUPT_INDEX');
  return { revision: parsed.revision, items: parsed.items, blockedHashCount: 0, storage: 'json' };
}

function tokenizeContext(text: string): Set<string> {
  const folded = text.normalize('NFKC').toLowerCase();
  const tokens = new Set<string>();
  for (const { segment, isWordLike } of ZH_SEGMENTER.segment(folded)) {
    if (!isWordLike) continue;
    const s = segment.trim();
    if (s) tokens.add(s);
  }
  const chars = [...folded];
  for (let i = 0; i < chars.length - 1; i++) {
    if (HAN_RE.test(chars[i]) && HAN_RE.test(chars[i + 1])) tokens.add(chars[i] + chars[i + 1]);
  }
  return tokens;
}

function scoreContextMatch(row: StickerRecord, context: string, contextTokens: ReadonlySet<string>): number {
  if (!context) return 0;
  let score = 0;
  const foldedCtx = context.normalize('NFKC').toLowerCase();
  for (const tag of row.tags) {
    if (isMood(tag)) continue;
    const ft = tag.normalize('NFKC').toLowerCase();
    const len = [...ft].length;
    if (len >= 2 && foldedCtx.includes(ft)) score += 3;
    else if (len === 1 && HAN_RE.test(ft) && foldedCtx.includes(ft)) score += 0.4;
  }
  if (row.desc && contextTokens.size) {
    const descTokens = tokenizeContext(row.desc);
    let descHits = 0;
    for (const tok of descTokens) {
      if (!contextTokens.has(tok)) continue;
      const len = [...tok].length;
      score += len >= 2 ? 5 : 0.4;
      descHits++;
      if (descHits >= 3) break;
    }
  }
  return score;
}

export interface PickStickerOptions {
  /** 可选，限定优先从指定角色/用途目录挑图 */
  folder?: string;
  /** 是否允许挑选 tone='fierce' 的偏凶表情（严肃/冲突后自动关闭） */
  allowFierce?: boolean;
  /** 是否允许挑选 tone='rude'（默认关闭） */
  allowRude?: boolean;
}

export interface PickedSticker {
  data: Buffer;
  digest: string;
  mime: StickerMime;
  file: string;
}

interface Candidate {
  parts: string[];
  file: string;
  digest: string;
  mime: StickerMime;
  score: number;
  lastUsedAt: number;
  pinned: boolean;
}

function chooseStickerCandidate(
  botDir: string,
  items: readonly StickerRecord[],
  mood: Mood,
  context: string,
  contextTokens: ReadonlySet<string>,
  recentSet: ReadonlySet<string>,
  opts: PickStickerOptions,
  requireMood: boolean,
): PickedSticker | undefined {
  const exact: Candidate[] = [];
  const scored: Candidate[] = [];
  const general: Candidate[] = [];

  for (const row of items) {
    if (row.status !== 'library') continue;
    if (row.tone === 'rude' && !opts.allowRude) continue;
    if (row.tone === 'fierce' && opts.allowFierce === false) continue;
    if (requireMood && !row.tags.includes(mood)) continue;
    const parts = parseImagePath(row.file);
    if (!parts) continue;
    const base = {
      parts,
      file: row.file,
      digest: row.sha256,
      mime: row.mime,
      lastUsedAt: row.lastUsedAt ?? 0,
      pinned: row.pinned === true,
    };
    if (row.cues !== undefined) {
      if (row.cues.some(cue => cue.length > 0 && context.includes(cue))) {
        exact.push({ ...base, score: 100 });
      }
    } else {
      const s = scoreContextMatch(row, context, contextTokens);
      if (s > 0) scored.push({ ...base, score: s });
      else general.push({ ...base, score: 0 });
    }
  }

  let eligible: Candidate[];
  if (exact.length) {
    const freshExact = exact.filter(item => !recentSet.has(item.digest));
    eligible = freshExact.length ? freshExact : exact;
  } else if (scored.length) {
    const freshScored = scored.filter(item => !recentSet.has(item.digest));
    if (freshScored.length) {
      const maxScore = Math.max(...freshScored.map(c => c.score));
      eligible = freshScored.filter(c => c.score >= maxScore * 0.75);
    } else {
      const freshGeneral = general.filter(item => !recentSet.has(item.digest));
      if (freshGeneral.length) {
        eligible = freshGeneral;
      } else {
        const maxScore = Math.max(...scored.map(c => c.score));
        eligible = scored.filter(c => c.score >= maxScore * 0.75);
      }
    }
  } else {
    const freshGeneral = general.filter(item => !recentSet.has(item.digest));
    eligible = freshGeneral.length ? freshGeneral : general;
  }
  if (!eligible.length) return;

  // 按最久未用排序（pinned 给 30 分钟新鲜度折让），从 Top-5 随机挑 1 张防老图霸屏。
  const ordered = [...eligible].sort((a, b) => {
    const effA = a.lastUsedAt - (a.pinned ? 30 * 60_000 : 0);
    const effB = b.lastUsedAt - (b.pinned ? 30 * 60_000 : 0);
    return effA - effB;
  });
  const topK = ordered.slice(0, Math.min(5, ordered.length));
  const chosen = topK[randomInt(topK.length)];
  const data = readStickerFile(botDir, chosen.parts, MAX_IMAGE_BYTES);
  if (data && signatures[chosen.mime].some(sig => data.subarray(0, sig.length).equals(sig))
      && createHash('sha256').update(data).digest('hex') === chosen.digest) {
    return { data, digest: chosen.digest, mime: chosen.mime, file: chosen.file };
  }
}

function pickStickerFromCatalog(
  botDir: string,
  loaded: LoadedCatalog,
  mood: Mood,
  context: string,
  previous?: string | readonly string[],
  opts: PickStickerOptions = {},
): PickedSticker | undefined {
  const recentSet = new Set<string>(
    typeof previous === 'string' ? [previous] : Array.isArray(previous) ? previous : [],
  );
  const contextTokens = context ? tokenizeContext(context) : new Set<string>();
  const wantedFolder = typeof opts.folder === 'string' ? opts.folder.trim() : '';
  if (wantedFolder) {
    const inFolder = loaded.items.filter(r => r.status === 'library' && folderOf(r.file) === wantedFolder);
    if (inFolder.length) {
      const exactMood = chooseStickerCandidate(botDir, inFolder, mood, context, contextTokens, recentSet, opts, true);
      if (exactMood) return exactMood;
      const anyInFolder = chooseStickerCandidate(botDir, inFolder, mood, context, contextTokens, recentSet, opts, false);
      if (anyInFolder) return anyInFolder;
    }
  }
  return chooseStickerCandidate(botDir, loaded.items, mood, context, contextTokens, recentSet, opts, true);
}

/**
 * 按情绪词选图：
 * 1) 仅从 status='library' 选图，自动排除 blocked 与不合时宜的 rude/fierce；
 * 2) cues 精准台词 > desc(权5)/自定义Tag(权3，单字0.4降权) 语境加权 > mood 通用池；
 * 3) 支持最近 8 张避重环 + 按 lastUsedAt ASC 最久未用 Top-5 随机（pinned 轻度加权）。
 */
export function pickSticker(
  botDir: string,
  mood: Mood,
  context: string,
  previous?: string | readonly string[],
  opts: PickStickerOptions = {},
): PickedSticker | undefined {
  try {
    const loaded = readCatalog(botDir);
    if (!loaded) return;
    return pickStickerFromCatalog(botDir, loaded, mood, context, previous, opts);
  } catch {
    // 索引缺失、损坏或文件不可读时，仍可在原回复中发送文字。
    return;
  }
}

export interface StickerViewItem {
  file: string;
  name: string;
  folder: string;
  sha256: string;
  mime: StickerMime;
  size: number;
  missing: boolean;
  status: StickerStatus;
  tags: string[];
  cues: string[];
  desc: string;
  avoid: string;
  tone: StickerTone;
  pinned: boolean;
  seenCount: number;
  useCount: number;
  lastUsedAt: number;
  taggedAt: number;
}

export interface StickerListQuery {
  selectedOnly?: string[];
  search?: string;
  status?: 'all' | 'untagged' | 'mood' | 'missing' | 'candidate' | 'blocked' | 'trash';
  tags?: string[];
  match?: 'all' | 'any';
  folder?: string;
  page?: number;
}

export interface FolderInfo {
  name: string;
  count: number;
  description: string;
}

export interface ActiveFolderHint {
  name: string;
  description: string;
  count: number;
}

export interface StickerListResult<T> {
  matches: string[];
  members: Array<[file: string, sha: string, marked: boolean]>;
  revision: string;
  storage: 'sqlite' | 'json';
  total: number;
  filtered: number;
  taggedMoodCount: number;
  untaggedCount: number;
  missingCount: number;
  candidateCount: number;
  blockedCount: number;
  trashCount: number;
  blockedHashCount: number;
  hasRootFiles: boolean;
  folders: FolderInfo[];
  moods: readonly Mood[];
  moodCounts: Record<string, number>;
  customTagCounts: { tag: string; count: number }[];
  page: number;
  pages: number;
  pageSize: number;
  items: StickerViewItem[];
  limits: {
    maxTags: number;
    maxTagChars: number;
    maxCues: number;
    maxCueChars: number;
    maxDescChars: number;
    maxAvoidChars: number;
  };
  t: T;
}

export interface StickerScanResult {
  added: number;
  moved: number;
  updated: number;
  missing: number;
  total: number;
  revision: string;
}

export interface AutoTagPatch {
  file: string;
  moods: string[];
  tags: string[];
  cues: string[];
  desc: string;
  avoid: string;
  tone: StickerTone | 'nsfw';
}

interface ThumbEntry {
  dataUrl: string;
  bytes: number;
}

interface StealCacheEntry {
  file: string;
  sha256: string;
  fileId?: string;
  mime: StickerMime;
  status: StickerStatus;
  seenCount: number;
  lastSeenAt: number;
  dhash?: string;
  phash?: string;
}

interface VisualCacheEntry {
  file: string;
  status: StickerStatus;
  animated: boolean;
  dhash: bigint;
  phash: bigint;
}

const STATUS_PRIORITY: Record<StickerStatus, number> = {
  blocked: 0,
  library: 1,
  candidate: 2,
  trash: 3,
};

export class StickerLibrary {
  private readonly thumbCache = new Map<string, ThumbEntry>();
  private thumbCacheBytes = 0;
  private db?: DatabaseSync;
  private cacheLoaded = false;
  private visualBackfilled = false;
  private readonly fileIndex = new Map<string, StealCacheEntry>();
  private readonly fileIdIndex = new Map<string, StealCacheEntry>();
  private readonly shaIndex = new Map<string, StealCacheEntry>();
  private readonly blockedSha = new Set<string>();
  private readonly blockedFileId = new Set<string>();
  private readonly visualEntries = new Map<string, VisualCacheEntry>();
  private readonly pendingSeen = new Map<string, { delta: number; lastSeenAt: number; fileId?: string }>();
  private readonly pendingPreSeen = new Map<string, { count: number; lastAt: number }>();
  private readonly pendingPreSeenDeletes = new Set<string>();
  private cachedFolderHints?: ActiveFolderHint[];
  private seenFlushTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly botDir: string) {}

  private openDb(create: boolean): DatabaseSync | undefined {
    if (this.db) return this.db;
    const db = openAndPrepareStickerDb(this.botDir, create);
    if (db) this.db = db;
    return db;
  }

  private withDb<T>(create: boolean, fn: (db: DatabaseSync) => T): T {
    const db = this.openDb(create);
    if (!db) throw new Error('NO_SQLITE');
    return fn(db);
  }

  private invalidateStealCache(): void {
    this.fileIndex.clear();
    this.fileIdIndex.clear();
    this.shaIndex.clear();
    this.blockedSha.clear();
    this.blockedFileId.clear();
    this.visualEntries.clear();
    this.cachedFolderHints = undefined;
    this.cacheLoaded = false;
    this.visualBackfilled = false;
  }

  private scheduleSeenFlush(): void {
    if (this.seenFlushTimer) return;
    this.seenFlushTimer = setTimeout(() => {
      this.seenFlushTimer = undefined;
      try { this.flushPendingSeen(); } catch { /* 静默重试由下次写入带出 */ }
    }, SEEN_FLUSH_MS);
    this.seenFlushTimer.unref();
  }

  loadPreSeen(ttlMs = PRE_SEEN_TTL_MS, maxRows = PRE_SEEN_MAX_ROWS): Array<{ preKey: string; count: number; lastAt: number }> {
    const cutoff = Date.now() - Math.max(60_000, ttlMs);
    const merged = new Map<string, { count: number; lastAt: number }>();
    try {
      const db = this.openDb(false);
      if (db) {
        const rows = db.prepare(
          'SELECT pre_key, count, last_at FROM pre_seen WHERE last_at >= ? ORDER BY last_at DESC LIMIT ?',
        ).all(cutoff, maxRows) as Array<{ pre_key: string; count: number; last_at: number }>;
        for (const r of rows) {
          if (r.pre_key) merged.set(r.pre_key, { count: Math.max(1, Number(r.count) || 1), lastAt: Number(r.last_at) || 0 });
        }
      }
    } catch {
      /* 读取失败时仅返回内存队列 */
    }
    for (const delKey of this.pendingPreSeenDeletes) merged.delete(delKey);
    for (const [k, v] of this.pendingPreSeen) {
      if (v.lastAt >= cutoff) merged.set(k, { ...v });
    }
    return [...merged.entries()]
      .sort((a, b) => a[1].lastAt - b[1].lastAt)
      .slice(-maxRows)
      .map(([preKey, v]) => ({ preKey, count: v.count, lastAt: v.lastAt }));
  }

  savePreSeen(preKey: string, count: number, lastAt: number): void {
    if (!preKey) return;
    this.pendingPreSeenDeletes.delete(preKey);
    this.pendingPreSeen.set(preKey, { count: Math.max(1, Math.trunc(count)), lastAt });
    this.scheduleSeenFlush();
  }

  deletePreSeen(preKey: string): void {
    if (!preKey) return;
    this.pendingPreSeen.delete(preKey);
    this.pendingPreSeenDeletes.add(preKey);
    this.scheduleSeenFlush();
  }

  flushPendingSeen(): void {
    if (this.seenFlushTimer) {
      clearTimeout(this.seenFlushTimer);
      this.seenFlushTimer = undefined;
    }
    if (!this.pendingSeen.size && !this.pendingPreSeen.size && !this.pendingPreSeenDeletes.size) return;
    const seenBatch = [...this.pendingSeen.entries()];
    const preSeenBatch = [...this.pendingPreSeen.entries()];
    const preSeenDeletes = [...this.pendingPreSeenDeletes];
    const db = this.openDb(preSeenBatch.length > 0);
    if (!db) {
      this.pendingSeen.clear();
      this.pendingPreSeen.clear();
      this.pendingPreSeenDeletes.clear();
      return;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (seenBatch.length) {
        const stmt = db.prepare(
          'UPDATE stickers SET seen_count = seen_count + ?, last_seen_at = MAX(last_seen_at, ?), file_id = COALESCE(file_id, ?) WHERE file = ?',
        );
        for (const [file, info] of seenBatch) {
          stmt.run(info.delta, info.lastSeenAt, info.fileId ?? null, file);
        }
      }
      if (preSeenDeletes.length) {
        const delStmt = db.prepare('DELETE FROM pre_seen WHERE pre_key = ?');
        for (const key of preSeenDeletes) delStmt.run(key);
      }
      if (preSeenBatch.length) {
        const upStmt = db.prepare(
          'INSERT INTO pre_seen(pre_key, count, last_at) VALUES(?, ?, ?) ON CONFLICT(pre_key) DO UPDATE SET count = excluded.count, last_at = excluded.last_at',
        );
        for (const [key, info] of preSeenBatch) {
          upStmt.run(key, info.count, info.lastAt);
        }
        const cutoff = Date.now() - PRE_SEEN_TTL_MS;
        db.prepare('DELETE FROM pre_seen WHERE last_at < ?').run(cutoff);
        db.prepare(
          'DELETE FROM pre_seen WHERE pre_key NOT IN (SELECT pre_key FROM pre_seen ORDER BY last_at DESC LIMIT ?)',
        ).run(PRE_SEEN_MAX_ROWS);
      }
      db.exec('COMMIT');
      // 仅在 COMMIT 成功后按增量扣减已提交项，遇 SQLITE_BUSY 回滚时完整保留待刷数据。
      for (const [file, info] of seenBatch) {
        const cur = this.pendingSeen.get(file);
        if (!cur) continue;
        const left = cur.delta - info.delta;
        if (left <= 0) this.pendingSeen.delete(file);
        else cur.delta = left;
      }
      for (const [key, info] of preSeenBatch) {
        const cur = this.pendingPreSeen.get(key);
        if (cur && cur.count === info.count && cur.lastAt === info.lastAt) this.pendingPreSeen.delete(key);
      }
      for (const key of preSeenDeletes) this.pendingPreSeenDeletes.delete(key);
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  private queueSeenBump(entry: StealCacheEntry, nowMs: number, fileId?: string): number {
    entry.seenCount += 1;
    entry.lastSeenAt = Math.max(entry.lastSeenAt, nowMs);
    if (fileId && !entry.fileId) {
      entry.fileId = fileId;
      this.fileIdIndex.set(fileId, entry);
      const norm = normalizeStickerFileId(fileId);
      if (norm && norm !== fileId) this.fileIdIndex.set(norm, entry);
    }
    const prev = this.pendingSeen.get(entry.file);
    this.pendingSeen.set(entry.file, {
      delta: (prev?.delta ?? 0) + 1,
      lastSeenAt: Math.max(prev?.lastSeenAt ?? 0, nowMs),
      fileId: prev?.fileId ?? fileId,
    });
    this.scheduleSeenFlush();
    return entry.seenCount;
  }

  private ensureStealCache(): void {
    if (this.cacheLoaded) return;
    this.flushPendingSeen();
    this.fileIndex.clear();
    this.fileIdIndex.clear();
    this.shaIndex.clear();
    this.blockedSha.clear();
    this.blockedFileId.clear();
    this.visualEntries.clear();

    const db = this.openDb(false);
    if (db) {
      const blks = db.prepare('SELECT sha256, file_id FROM blocked_hashes').all() as Array<{ sha256: string; file_id: string | null }>;
      for (const b of blks) {
        if (b.sha256) this.blockedSha.add(b.sha256);
        if (b.file_id) {
          this.blockedFileId.add(b.file_id);
          const norm = normalizeStickerFileId(b.file_id);
          if (norm) this.blockedFileId.add(norm);
        }
      }
      const rows = db.prepare(
        'SELECT file, sha256, file_id, dhash, phash, mime, status, seen_count, last_seen_at FROM stickers',
      ).all() as Array<{
        file: string;
        sha256: string;
        file_id: string | null;
        dhash: string;
        phash: string;
        mime: string;
        status: string;
        seen_count: number;
        last_seen_at: number;
      }>;
      for (const r of rows) {
        if (r.mime !== 'image/png' && r.mime !== 'image/jpeg' && r.mime !== 'image/gif') continue;
        const status: StickerStatus = STATUS_SET.has(r.status) ? (r.status as StickerStatus) : 'library';
        const dhash = isValidHex64(r.dhash) ? r.dhash : undefined;
        const phash = isValidHex64(r.phash) ? r.phash : undefined;
        const entry: StealCacheEntry = {
          file: r.file,
          sha256: r.sha256,
          ...(r.file_id ? { fileId: r.file_id } : {}),
          mime: r.mime,
          status,
          seenCount: r.seen_count ?? 1,
          lastSeenAt: r.last_seen_at ?? 0,
          ...(dhash ? { dhash } : {}),
          ...(phash ? { phash } : {}),
        };
        this.fileIndex.set(entry.file, entry);
        const prevSha = this.shaIndex.get(entry.sha256);
        if (!prevSha || STATUS_PRIORITY[entry.status] < STATUS_PRIORITY[prevSha.status]) {
          this.shaIndex.set(entry.sha256, entry);
        }
        if (entry.fileId) {
          const keys = [entry.fileId];
          const norm = normalizeStickerFileId(entry.fileId);
          if (norm && norm !== entry.fileId) keys.push(norm);
          for (const key of keys) {
            const prevFid = this.fileIdIndex.get(key);
            if (!prevFid || STATUS_PRIORITY[entry.status] < STATUS_PRIORITY[prevFid.status]) {
              this.fileIdIndex.set(key, entry);
            }
          }
        }
        if (status !== 'trash' && dhash && phash) {
          const d = parseHex64(dhash);
          const p = parseHex64(phash);
          if (d !== undefined && p !== undefined) {
            this.visualEntries.set(entry.file, {
              file: entry.file,
              status,
              animated: entry.mime === 'image/gif',
              dhash: d,
              phash: p,
            });
          }
        }
      }
    }
    this.cacheLoaded = true;
  }

  private async ensureVisualBackfilled(): Promise<void> {
    this.ensureStealCache();
    if (this.visualBackfilled) return;
    const missing: StealCacheEntry[] = [];
    for (const entry of this.fileIndex.values()) {
      if (entry.status !== 'trash' && !this.visualEntries.has(entry.file)) {
        missing.push(entry);
      }
    }
    if (!missing.length) {
      this.visualBackfilled = true;
      return;
    }
    const computed: Array<{ file: string; dhash: string; phash: string }> = [];
    for (const entry of missing) {
      const parts = parseImagePath(entry.file);
      if (!parts) continue;
      const data = readStickerFile(this.botDir, parts, MAX_IMAGE_BYTES);
      if (!data) continue;
      try {
        const fp = await computeVisualFingerprint(data);
        const d = parseHex64(fp.dhash);
        const p = parseHex64(fp.phash);
        if (d === undefined || p === undefined) continue;
        entry.dhash = fp.dhash;
        entry.phash = fp.phash;
        this.visualEntries.set(entry.file, {
          file: entry.file,
          status: entry.status,
          animated: entry.mime === 'image/gif',
          dhash: d,
          phash: p,
        });
        computed.push({ file: entry.file, dhash: fp.dhash, phash: fp.phash });
      } catch {
        // 单张坏图不影响全库视觉补全
      }
    }
    if (computed.length) {
      const db = this.openDb(false);
      if (db) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const stmt = db.prepare('UPDATE stickers SET dhash = ?, phash = ? WHERE file = ?');
          for (const c of computed) stmt.run(c.dhash, c.phash, c.file);
          db.exec('COMMIT');
        } catch {
          try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        }
      }
    }
    this.visualBackfilled = true;
  }

  close(): void {
    try { this.flushPendingSeen(); } catch { /* ignore */ }
    if (this.db) {
      try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
      try { this.db.close(); } catch { /* ignore */ }
      this.db = undefined;
    }
    this.invalidateStealCache();
  }

  private getThumbCached(sha256: string): string | undefined {
    const hit = this.thumbCache.get(sha256);
    if (!hit) return undefined;
    this.thumbCache.delete(sha256);
    this.thumbCache.set(sha256, hit);
    return hit.dataUrl;
  }

  private setThumbCached(sha256: string, dataUrl: string) {
    const bytes = Buffer.byteLength(dataUrl, 'utf8');
    if (bytes > THUMB_CACHE_MAX_BYTES / 4) return;
    const prev = this.thumbCache.get(sha256);
    if (prev) {
      this.thumbCache.delete(sha256);
      this.thumbCacheBytes -= prev.bytes;
    }
    this.thumbCache.set(sha256, { dataUrl, bytes });
    this.thumbCacheBytes += bytes;
    for (const [k, v] of this.thumbCache) {
      if (this.thumbCache.size <= THUMB_CACHE_MAX_ENTRIES && this.thumbCacheBytes <= THUMB_CACHE_MAX_BYTES) break;
      this.thumbCache.delete(k);
      this.thumbCacheBytes -= v.bytes;
    }
  }

  private readState(): LoadedCatalog {
    this.flushPendingSeen();
    try {
      const db = this.openDb(false);
      if (db) return readCatalogFromDb(db);
      const loaded = readCatalog(this.botDir);
      if (loaded) return loaded;
      return { revision: 'empty', items: [], blockedHashCount: 0, storage: 'sqlite' };
    } catch (err) {
      if (err instanceof Error && err.message === 'CORRUPT_INDEX') {
        throw new Error('表情索引格式损坏，请先检查或备份 worlds/qqmote/stickers/index.json');
      }
      throw err;
    }
  }

  pick(mood: Mood, context: string, previous?: string | readonly string[], opts?: PickStickerOptions): PickedSticker | undefined {
    try {
      const loaded = this.readState();
      if (!loaded.items.length) return;
      return pickStickerFromCatalog(this.botDir, loaded, mood, context, previous, opts);
    } catch {
      return;
    }
  }

  recordUsed(sha256: string, nowMs = Date.now()): void {
    try {
      const db = this.openDb(false);
      if (!db || getMeta(db, 'source') !== 'sqlite') return;
      db.prepare('UPDATE stickers SET use_count = use_count + 1, last_used_at = ? WHERE sha256 = ? AND status = ?')
        .run(nowMs, sha256, 'library');
    } catch {
      /* 统计写入失败不影响正常发送 */
    }
  }

  listFolderDescriptions(): Map<string, string> {
    const out = new Map<string, string>();
    try {
      const db = this.openDb(false);
      if (!db) return out;
      const rows = db.prepare('SELECT folder, description FROM sticker_folders').all() as Array<{ folder: string; description: string }>;
      for (const r of rows) {
        if (r.folder && r.folder !== '_stolen' && !r.folder.startsWith('_stolen/')) {
          out.set(r.folder, r.description ?? '');
        }
      }
    } catch {
      /* 忽略旧库或未建库读取异常 */
    }
    return out;
  }

  /** 供 qqmote_reply 动态暴露可用表情分类与说明（带内存缓存，零热路径 I/O）。 */
  listActiveFolderHints(maxFolders = 12): ActiveFolderHint[] {
    if (this.cachedFolderHints) return this.cachedFolderHints.slice(0, maxFolders);
    try {
      const { items } = this.readState();
      if (!items.length) {
        this.cachedFolderHints = [];
        return [];
      }
      const counts = new Map<string, number>();
      for (const item of items) {
        if (item.status !== 'library') continue;
        const folder = folderOf(item.file);
        if (!folder || folder === '_stolen' || folder.startsWith('_stolen/')) continue;
        counts.set(folder, (counts.get(folder) ?? 0) + 1);
      }
      if (!counts.size) {
        this.cachedFolderHints = [];
        return [];
      }
      const descs = this.listFolderDescriptions();
      const sorted = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
        .map(([name, count]) => ({ name, count, description: descs.get(name) ?? '' }));
      this.cachedFolderHints = sorted;
      return sorted.slice(0, maxFolders);
    } catch {
      return [];
    }
  }

  list<T>(query: StickerListQuery | undefined, t: T): StickerListResult<T> {
    const { revision, items, blockedHashCount, storage } = this.readState();
    const stickersDir = resolveStickersDir(this.botDir, false);

    const moodCounts: Record<string, number> = Object.fromEntries(MOODS.map(m => [m, 0]));
    const customMap = new Map<string, number>();
    const folderMap = new Map<string, number>();
    let taggedMoodCount = 0;
    let untaggedCount = 0;
    let missingCount = 0;
    let candidateCount = 0;
    let blockedCount = 0;
    let trashCount = 0;
    let libraryTotal = 0;
    let hasRootFiles = false;

    const views: StickerViewItem[] = items.map(item => {
      const parts = parseImagePath(item.file)!;
      const folder = folderOf(item.file);
      const name = parts[parts.length - 1];
      const st = stickersDir ? statLocalUnder(stickersDir, parts) : { ok: false as const };
      const missing = !st.ok;

      if (item.status === 'candidate') candidateCount++;
      else if (item.status === 'blocked') blockedCount++;
      else if (item.status === 'trash') trashCount++;
      else {
        libraryTotal++;
        if (missing) missingCount++;
        if (!folder) hasRootFiles = true;
        else folderMap.set(folder, (folderMap.get(folder) ?? 0) + 1);

        let hasMood = false;
        for (const tag of item.tags) {
          if (isMood(tag)) {
            hasMood = true;
            moodCounts[tag] = (moodCounts[tag] ?? 0) + 1;
          } else {
            customMap.set(tag, (customMap.get(tag) ?? 0) + 1);
          }
        }
        if (hasMood) taggedMoodCount++;
        if (!missing && item.tags.length === 0) untaggedCount++;
      }

      return {
        file: item.file,
        name,
        folder,
        sha256: item.sha256,
        mime: item.mime,
        size: st.ok ? st.size : (item.bytes ?? 0),
        missing,
        status: item.status,
        tags: [...item.tags],
        cues: item.cues ? [...item.cues] : [],
        desc: item.desc ?? '',
        avoid: item.avoid ?? '',
        tone: item.tone,
        pinned: item.pinned === true,
        seenCount: item.seenCount,
        useCount: item.useCount,
        lastUsedAt: item.lastUsedAt,
        taggedAt: item.taggedAt,
      };
    });

    const q = typeof query?.search === 'string' ? query.search.trim().toLowerCase() : '';
    const status = query?.status ?? 'all';
    const selectedTags = Array.isArray(query?.tags)
      ? [...new Set(query.tags.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(cleanText))]
      : [];
    const matchMode = query?.match === 'any' ? 'any' : 'all';
    const folderFilter = typeof query?.folder === 'string' ? query.folder : '';

    const scope = status === 'candidate' || status === 'blocked' || status === 'trash' ? status : 'library';
    const members = views.filter(item => item.status === scope);
    const only = Array.isArray(query?.selectedOnly) ? new Set(query.selectedOnly) : undefined;
    const matched = members.filter(item => {
      if (only) return only.has(item.file);
      if (scope === 'library') {
        if (status === 'untagged' && (item.missing || item.tags.length > 0)) return false;
        if (status === 'mood' && !item.tags.some(isMood)) return false;
        if (status === 'missing' && !item.missing) return false;
      }

      if (folderFilter === '.') {
        if (item.folder !== '') return false;
      } else if (folderFilter) {
        if (item.folder !== folderFilter) return false;
      }

      if (selectedTags.length > 0) {
        if (matchMode === 'any') {
          if (!selectedTags.some(tag => item.tags.includes(tag))) return false;
        } else if (!selectedTags.every(tag => item.tags.includes(tag))) {
          return false;
        }
      }

      if (q) {
        const hay = `${item.file}\n${item.tags.join(' ')}\n${item.cues.join(' ')}\n${item.desc}\n${item.avoid}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // 候选池按出现频次与最近见到降序，正式库按置顶+路径序。
    if (status === 'candidate') {
      matched.sort((a, b) => b.seenCount - a.seenCount || a.file.localeCompare(b.file, 'zh-Hans-CN'));
    } else {
      matched.sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.file.localeCompare(b.file, 'zh-Hans-CN'));
    }

    const pages = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
    const reqPage = typeof query?.page === 'number' && Number.isInteger(query.page) ? query.page : 0;
    const page = Math.max(0, Math.min(pages - 1, reqPage));
    const pageItems = matched.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

    const folderDescs = this.listFolderDescriptions();
    for (const name of folderDescs.keys()) {
      if (!folderMap.has(name)) folderMap.set(name, 0);
    }
    if (stickersDir) {
      try {
        for (const entry of readdirSync(stickersDir, { withFileTypes: true })) {
          const name = entry.name;
          if (!entry.isDirectory() || name.startsWith('.') || name === '_stolen' || !isValidSegment(name)) continue;
          const abs = join(stickersDir, name);
          try {
            if (lstatSync(abs).isSymbolicLink()) continue;
          } catch {
            continue;
          }
          if (!folderMap.has(name)) folderMap.set(name, 0);
        }
      } catch {
        /* 忽略目录扫描异常 */
      }
    }

    const folders: FolderInfo[] = Array.from(folderMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([name, count]) => ({ name, count, description: folderDescs.get(name) ?? '' }));

    const customTagCounts = Array.from(customMap.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([tag, count]) => ({ tag, count }));

    return {
      revision,
      storage,
      total: libraryTotal,
      filtered: matched.length,
      matches: matched.map(i => i.file),
      members: members.map(i => [i.file, i.sha256, Boolean(i.tags.length || i.desc || i.cues.length || i.avoid || i.taggedAt || i.tone !== 'neutral')]),
      taggedMoodCount,
      untaggedCount,
      missingCount,
      candidateCount,
      blockedCount,
      trashCount,
      blockedHashCount,
      hasRootFiles,
      folders,
      moods: MOODS,
      moodCounts,
      customTagCounts,
      page,
      pages,
      pageSize: PAGE_SIZE,
      items: pageItems,
      limits: {
        maxTags: MAX_TAGS,
        maxTagChars: MAX_TAG_CHARS,
        maxCues: MAX_CUES,
        maxCueChars: MAX_CUE_CHARS,
        maxDescChars: MAX_DESC_CHARS,
        maxAvoidChars: MAX_AVOID_CHARS,
      },
      t,
    };
  }

  async thumbs(filesInput: unknown): Promise<Record<string, string>> {
    if (!Array.isArray(filesInput)) throw new Error('无效的缩略图请求');
    const unique = [...new Set(filesInput.filter((x): x is string => typeof x === 'string'))].slice(0, MAX_THUMB_BATCH);
    if (!unique.length) return {};

    const { items } = this.readState();
    const byFile = new Map(items.map(it => [it.file, it]));
    const out: Record<string, string> = {};
    const pending: Array<{ file: string; parts: string[]; sha256: string }> = [];

    for (const rawFile of unique) {
      const parts = parseImagePath(rawFile);
      if (!parts) continue;
      const file = parts.join('/');
      const rec = byFile.get(file);
      if (!rec) continue;
      const cached = this.getThumbCached(rec.sha256);
      if (cached) out[file] = cached;
      else pending.push({ file, parts, sha256: rec.sha256 });
    }
    if (!pending.length) return out;

    const { default: sharp } = await import('sharp');
    const concurrency = 6;
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const job = pending[cursor++];
        try {
          const data = readStickerFile(this.botDir, job.parts, MAX_IMAGE_BYTES);
          if (!data) continue;
          const mime = detectStickerMime(data);
          if (!mime) continue;
          const digest = createHash('sha256').update(data).digest('hex');
          const cachedByActual = this.getThumbCached(digest);
          if (cachedByActual) {
            out[job.file] = cachedByActual;
            continue;
          }
          const webp = await sharp(data, { limitInputPixels: 24_000_000, pages: 1, failOn: 'error' })
            .autoOrient()
            .resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 76 })
            .toBuffer();
          const dataUrl = `data:image/webp;base64,${webp.toString('base64')}`;
          this.setThumbCached(digest, dataUrl);
          if (digest !== job.sha256) this.setThumbCached(job.sha256, dataUrl);
          out[job.file] = dataUrl;
        } catch {
          // 单张坏图不影响同页其他缩略图渲染
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()));
    return out;
  }

  save(revision: unknown, fileInput: unknown, patch: unknown): { revision: string; item: StickerRecord } {
    if (typeof revision !== 'string') throw new Error('缺少索引版本号');
    const parts = parseImagePath(fileInput);
    if (!parts) throw new Error('无效的表情路径');
    if (!isRecord(patch)) throw new Error('无效的标签变更');
    const file = parts.join('/');

    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const curRev = getMeta(db, 'revision') ?? 'empty';
      if (curRev !== revision) throw new Error('表情索引已变更，请刷新后再保存');
      const rawRow = db.prepare('SELECT * FROM stickers WHERE file = ?').get(file) as RawStickerRow | undefined;
      const existing = rawRow ? rowToRecord(rawRow) : undefined;
      if (!existing) throw new Error('未找到该表情记录，请先刷新或扫描目录');

      const tags = patch.tags === undefined ? existing.tags : normalizeList(patch.tags, MAX_TAGS, MAX_TAG_CHARS, true);
      const cues = patch.cues === undefined
        ? existing.cues
        : normalizeList(patch.cues, MAX_CUES, MAX_CUE_CHARS, true);
      const desc = patch.desc === undefined ? (existing.desc ?? '') : normalizeTextField(patch.desc, MAX_DESC_CHARS, true, '画面描述');
      const avoid = patch.avoid === undefined ? (existing.avoid ?? '') : normalizeTextField(patch.avoid, MAX_AVOID_CHARS, true, '禁发提醒');
      let tone: StickerTone = existing.tone;
      if (patch.tone !== undefined) {
        if (typeof patch.tone !== 'string' || !TONE_SET.has(patch.tone)) throw new Error('无效的语气分级');
        tone = patch.tone as StickerTone;
      }
      const pinned = patch.pinned === undefined ? existing.pinned === true : Boolean(patch.pinned);
      let status: StickerStatus = existing.status;
      if (patch.status !== undefined) {
        if (typeof patch.status !== 'string' || !STATUS_SET.has(patch.status)) throw new Error('无效的表情状态');
        status = patch.status as StickerStatus;
      }

      const updated: StickerRecord = {
        ...existing,
        status,
        tags,
        ...(cues && cues.length > 0 ? { cues } : {}),
        ...(desc ? { desc } : {}),
        ...(avoid ? { avoid } : {}),
        tone,
        ...(pinned ? { pinned: true } : {}),
      };
      if (!cues || cues.length === 0) delete updated.cues;
      if (!desc) delete updated.desc;
      if (!avoid) delete updated.avoid;
      if (!pinned) delete updated.pinned;

      const nextRev = nextRevision();
      db.exec('BEGIN IMMEDIATE');
      try {
        upsertRecord(db, updated);
        if (status === 'blocked') {
          db.prepare('INSERT INTO blocked_hashes(sha256, file_id, reason, blocked_at) VALUES(?, ?, ?, ?) ON CONFLICT(sha256) DO UPDATE SET blocked_at = excluded.blocked_at')
            .run(updated.sha256, updated.fileId ?? null, 'manual', Date.now());
        } else if (existing.status === 'blocked') {
          db.prepare('DELETE FROM blocked_hashes WHERE sha256 = ?').run(updated.sha256);
        }
        setMeta(db, 'source', 'sqlite');
        setMeta(db, 'revision', nextRev);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return { revision: nextRev, item: updated };
    });
    this.invalidateStealCache();
    return out;
  }

  scan(): StickerScanResult {
    const stickersDir = resolveStickersDir(this.botDir, true);
    if (!stickersDir) throw new Error('无法访问表情包目录（请检查符号链接或路径权限）');

    const discovered: Array<{ file: string; sha256: string; mime: StickerMime; bytes: number }> = [];
    const walk = (relParts: string[]) => {
      if (discovered.length >= MAX_ITEMS) return;
      const absDir = join(stickersDir, ...relParts);
      let entries;
      try {
        entries = readdirSync(absDir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
      for (const entry of entries) {
        if (discovered.length >= MAX_ITEMS) break;
        const name = entry.name;
        if (name.startsWith('.') || (relParts.length === 0 && (name === 'index.json' || name === DB_FILE || name.startsWith(`${DB_FILE}-`)))) continue;
        if (!isValidSegment(name)) continue;
        const nextParts = [...relParts, name];
        const absPath = join(stickersDir, ...nextParts);
        let st;
        try {
          st = lstatSync(absPath);
        } catch {
          continue;
        }
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          if (nextParts.length < MAX_DEPTH) walk(nextParts);
          continue;
        }
        if (!st.isFile() || st.nlink !== 1 || !imageExt.test(name) || !st.size || st.size > MAX_IMAGE_BYTES) continue;
        try {
          const data = readStickerFile(this.botDir, nextParts, MAX_IMAGE_BYTES);
          if (!data) continue;
          const mime = detectStickerMime(data);
          if (!mime) continue;
          const sha256 = createHash('sha256').update(data).digest('hex');
          discovered.push({ file: nextParts.join('/'), sha256, mime, bytes: data.length });
        } catch {
          // 跳过不可读文件
        }
      }
    };
    walk([]);

    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const existingRows = db.prepare('SELECT * FROM stickers ORDER BY file ASC').all() as unknown as RawStickerRow[];
      const oldItems = existingRows.map(rowToRecord).filter((r): r is StickerRecord => r !== undefined);
      const blockedSet = new Set(
        (db.prepare('SELECT sha256 FROM blocked_hashes').all() as Array<{ sha256: string }>).map(r => r.sha256),
      );

      const oldByFile = new Map(oldItems.map(it => [it.file, it]));
      const diskFiles = new Set(discovered.map(d => d.file));

      const missingOld = oldItems.filter(it => !diskFiles.has(it.file));
      const shaCounts = new Map<string, number>();
      for (const it of missingOld) shaCounts.set(it.sha256, (shaCounts.get(it.sha256) ?? 0) + 1);
      const movableBySha = new Map<string, StickerRecord>();
      for (const it of missingOld) {
        if (shaCounts.get(it.sha256) === 1) movableBySha.set(it.sha256, it);
      }

      let added = 0;
      let moved = 0;
      let updated = 0;
      const consumedOldFiles = new Set<string>();
      const nextItems: StickerRecord[] = [];
      const now = Date.now();

      for (const disk of discovered) {
        const exact = oldByFile.get(disk.file);
        if (exact) {
          consumedOldFiles.add(exact.file);
          const changed = exact.sha256 !== disk.sha256 || exact.mime !== disk.mime;
          if (changed) updated++;
          nextItems.push({
            ...exact,
            sha256: disk.sha256,
            mime: disk.mime,
            bytes: disk.bytes,
            ...(changed ? { dhash: undefined, phash: undefined } : {}),
          });
          continue;
        }
        const migrated = movableBySha.get(disk.sha256);
        if (migrated) {
          movableBySha.delete(disk.sha256);
          consumedOldFiles.add(migrated.file);
          moved++;
          nextItems.push({ ...migrated, file: disk.file, sha256: disk.sha256, mime: disk.mime, bytes: disk.bytes });
          continue;
        }
        // _stolen 目录内命中黑名单的新文件直接忽略
        const isStolen = disk.file.startsWith('_stolen/');
        if (isStolen && blockedSet.has(disk.sha256)) continue;
        added++;
        nextItems.push({
          file: disk.file,
          sha256: disk.sha256,
          mime: disk.mime,
          bytes: disk.bytes,
          status: isStolen ? 'candidate' : 'library',
          tags: [],
          tone: 'neutral',
          seenCount: 1,
          useCount: 0,
          firstSeenAt: now,
          lastSeenAt: now,
          lastUsedAt: 0,
          taggedAt: 0,
        });
      }

      let missing = 0;
      for (const old of missingOld) {
        if (consumedOldFiles.has(old.file)) continue;
        if (nextItems.length >= MAX_ITEMS) break;
        if (old.status === 'library') missing++;
        nextItems.push(old);
      }

      const nextRev = nextRevision();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec('DELETE FROM stickers');
        for (const rec of nextItems) upsertRecord(db, rec);
        setMeta(db, 'source', 'sqlite');
        setMeta(db, 'revision', nextRev);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }

      const libraryCount = nextItems.filter(i => i.status === 'library').length;
      return { added, moved, updated, missing, total: libraryCount, revision: nextRev };
    });
    this.invalidateStealCache();
    return out;
  }

  pruneMissing(revision: unknown): { removed: number; total: number; revision: string } {
    if (typeof revision !== 'string') throw new Error('缺少索引版本号');
    const stickersDir = resolveStickersDir(this.botDir, false);
    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const curRev = getMeta(db, 'revision') ?? 'empty';
      if (curRev !== revision) throw new Error('表情索引已变更，请刷新后再试');
      const rows = db.prepare('SELECT * FROM stickers').all() as unknown as RawStickerRow[];
      let removed = 0;
      let keptLibrary = 0;
      const toDelete: string[] = [];
      for (const r of rows) {
        const parts = parseImagePath(r.file);
        const ok = !!(stickersDir && parts && statLocalUnder(stickersDir, parts).ok);
        if (!ok && r.status !== 'blocked') {
          toDelete.push(r.file);
          removed++;
        } else if (r.status === 'library') {
          keptLibrary++;
        }
      }
      if (!removed) return { removed: 0, total: keptLibrary, revision: curRev };
      const nextRev = nextRevision();
      db.exec('BEGIN IMMEDIATE');
      try {
        const del = db.prepare('DELETE FROM stickers WHERE file = ?');
        for (const f of toDelete) del.run(f);
        setMeta(db, 'source', 'sqlite');
        setMeta(db, 'revision', nextRev);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return { removed, total: keptLibrary, revision: nextRev };
    });
    if (out.removed > 0) this.invalidateStealCache();
    return out;
  }

  private ensureTargetDir(stickersDir: string, targetFolder: string): string {
    if (!targetFolder) return stickersDir;
    const parts = targetFolder.split('/');
    let cur = stickersDir;
    for (const part of parts) {
      cur = join(cur, part);
      if (!existsSync(cur)) mkdirSync(cur);
      const st = lstatSync(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error('目标目录无效或包含符号链接');
      }
    }
    const realTarget = realpathSync.native(cur);
    if (relative(stickersDir, realTarget) !== parts.join(sep)) {
      throw new Error('目标目录路径越界');
    }
    return realTarget;
  }

  private movePhysicalFile(
    stickersDir: string,
    oldParts: string[],
    targetFolder: string,
    reservedFiles: Set<string>,
  ): { newFile: string; srcAbs: string; dstAbs: string } {
    if (!statLocalUnder(stickersDir, oldParts).ok) {
      throw new Error('本地图片文件不存在或不可移动');
    }
    const srcAbs = join(stickersDir, ...oldParts);
    const targetDir = this.ensureTargetDir(stickersDir, targetFolder);
    const origName = oldParts[oldParts.length - 1];
    const dot = origName.lastIndexOf('.');
    const stem = dot > 0 ? origName.slice(0, dot) : origName;
    const ext = dot > 0 ? origName.slice(dot) : '';

    let candidateName = origName;
    let newFile = targetFolder ? `${targetFolder}/${candidateName}` : candidateName;
    let dstAbs = join(targetDir, candidateName);
    let seq = 2;
    while (reservedFiles.has(newFile) || existsSync(dstAbs)) {
      candidateName = `${stem}-${seq++}${ext}`;
      newFile = targetFolder ? `${targetFolder}/${candidateName}` : candidateName;
      dstAbs = join(targetDir, candidateName);
      if (seq > 1000) throw new Error('目标目录同名文件过多');
    }
    try {
      renameSync(srcAbs, dstAbs);
    } catch {
      const data = readStickerFile(this.botDir, oldParts, MAX_IMAGE_BYTES);
      if (!data) throw new Error('读取待移动图片失败');
      writeFileSync(dstAbs, data, { flag: 'wx' });
      rmSync(srcAbs, { force: true });
    }
    reservedFiles.add(newFile);
    return { newFile, srcAbs, dstAbs };
  }

  createFolder(nameInput: unknown, descInput?: unknown): { folder: FolderInfo; revision: string } {
    const name = validateFolderName(nameInput);
    const description = normalizeFolderDesc(descInput);
    const stickersDir = resolveStickersDir(this.botDir, true);
    if (!stickersDir) throw new Error('无法访问表情包目录');
    this.ensureTargetDir(stickersDir, name);

    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const nextRev = nextRevision();
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          'INSERT INTO sticker_folders(folder, description, updated_at) VALUES(?, ?, ?) ON CONFLICT(folder) DO UPDATE SET description = excluded.description, updated_at = excluded.updated_at',
        ).run(name, description, now);
        setMeta(db, 'source', 'sqlite');
        setMeta(db, 'revision', nextRev);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      const rows = db.prepare('SELECT file FROM stickers WHERE status = ?').all('library') as Array<{ file: string }>;
      const count = rows.filter(r => folderOf(r.file) === name).length;
      return { folder: { name, count, description }, revision: nextRev };
    });
    this.invalidateStealCache();
    return out;
  }

  saveFolderMeta(folderInput: unknown, descInput: unknown): { folder: FolderInfo; revision: string } {
    const folder = validateFolderPath(folderInput, false);
    const description = normalizeFolderDesc(descInput);
    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const nextRev = nextRevision();
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          'INSERT INTO sticker_folders(folder, description, updated_at) VALUES(?, ?, ?) ON CONFLICT(folder) DO UPDATE SET description = excluded.description, updated_at = excluded.updated_at',
        ).run(folder, description, now);
        setMeta(db, 'source', 'sqlite');
        setMeta(db, 'revision', nextRev);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      const rows = db.prepare('SELECT file FROM stickers WHERE status = ?').all('library') as Array<{ file: string }>;
      const count = rows.filter(r => folderOf(r.file) === folder).length;
      return { folder: { name: folder, count, description }, revision: nextRev };
    });
    this.invalidateStealCache();
    return out;
  }

  moveSticker(
    revision: unknown,
    fileInput: unknown,
    targetFolderInput: unknown,
  ): { revision: string; file: string; item: StickerRecord } {
    if (typeof revision !== 'string') throw new Error('缺少索引版本号');
    const oldParts = parseImagePath(fileInput);
    if (!oldParts) throw new Error('无效的表情路径');
    const oldFile = oldParts.join('/');
    const targetFolder = validateFolderPath(targetFolderInput, true);
    const stickersDir = resolveStickersDir(this.botDir, true);
    if (!stickersDir) throw new Error('无法访问表情包目录');

    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const curRev = getMeta(db, 'revision') ?? 'empty';
      if (curRev !== revision) throw new Error('表情索引已变更，请刷新后再试');
      const rawRow = db.prepare('SELECT * FROM stickers WHERE file = ?').get(oldFile) as RawStickerRow | undefined;
      const existing = rawRow ? rowToRecord(rawRow) : undefined;
      if (!existing) throw new Error('未找到该表情记录，请先刷新或扫描目录');
      if (folderOf(oldFile) === targetFolder) {
        return { revision: curRev, file: oldFile, item: existing };
      }

      const reserved = new Set(
        (db.prepare('SELECT file FROM stickers').all() as Array<{ file: string }>).map(r => r.file),
      );
      const movedPhys = this.movePhysicalFile(stickersDir, oldParts, targetFolder, reserved);
      const updated: StickerRecord = { ...existing, file: movedPhys.newFile };
      const nextRev = nextRevision();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM stickers WHERE file = ?').run(oldFile);
        upsertRecord(db, updated);
        setMeta(db, 'source', 'sqlite');
        setMeta(db, 'revision', nextRev);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        try { renameSync(movedPhys.dstAbs, movedPhys.srcAbs); } catch { /* ignore */ }
        throw e;
      }
      return { revision: nextRev, file: movedPhys.newFile, item: updated };
    });
    if (out.file !== oldFile) this.invalidateStealCache();
    return out;
  }

  validateSelection(revision: unknown, input: unknown, allowed: StickerStatus[]): string[] {
    if (!Array.isArray(input) || !input.length || input.length > MAX_ITEMS
        || !input.every(f => typeof f === 'string' && parseImagePath(f)?.join('/') === f)) {
      throw new Error('无效的表情选择');
    }
    const { items, revision: current } = this.readState();
    const eligible = new Set(items.filter(i => allowed.includes(i.status)).map(i => i.file));
    if (current !== revision || input.some(f => !eligible.has(f))) throw new Error('表情索引已变更，请刷新后再试');
    return [...new Set<string>(input)];
  }

  private batch(revision: unknown, action: unknown, input: unknown, folder: unknown) {
    const scopes = {
      move: 'library', clear: 'library', promote: 'candidate', disable: 'candidate',
      enable: 'blocked', restore: 'trash', delete: 'trash',
    } as const;
    if (typeof action !== 'string' || !Object.hasOwn(scopes, action)) throw new Error('无效的批量操作');
    const scope = scopes[action as keyof typeof scopes];
    const files = this.validateSelection(revision, input, [scope]);
    if (action === 'delete') return this.clearByStatus('trash', revision, new Set(files));
    if (action === 'disable') return this.block(revision, files, 'manual', true);
    if (action === 'clear') {
      this.flushPendingSeen();
      const result = this.withDb(true, db => {
        db.exec('BEGIN IMMEDIATE');
        try {
          if (getMeta(db, 'revision') !== revision) throw new Error('表情索引已变更，请刷新后再试');
          const clear = db.prepare(`UPDATE stickers SET tags_json='[]', cues_json=NULL, desc='', avoid='',
            tone='neutral', tagged_at=0 WHERE file=? AND status='library'`);
          for (const file of files) clear.run(file);
          const next = nextRevision();
          setMeta(db, 'source', 'sqlite');
          setMeta(db, 'revision', next);
          db.exec('COMMIT');
          return { revision: next, cleared: files.length };
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });
      this.invalidateStealCache();
      return result;
    }
    const target = action === 'move' || action === 'promote' ? validateFolderPath(folder, true) : undefined;
    return this.promote(revision, files, target, action === 'move');
  }

  promote(revision: unknown, filesInput: unknown, targetFolderInput?: unknown, moving = false): { promoted: number; revision: string } {
    if (typeof revision !== 'string') throw new Error('缺少索引版本号');
    const files = Array.isArray(filesInput) ? filesInput.filter((f): f is string => typeof f === 'string') : [];
    if (!files.length) return { promoted: 0, revision };
    const hasTargetFolder = targetFolderInput !== undefined && targetFolderInput !== null;
    const targetFolder = hasTargetFolder ? validateFolderPath(targetFolderInput, true) : undefined;
    const stickersDir = hasTargetFolder ? resolveStickersDir(this.botDir, true) : undefined;
    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const curRev = getMeta(db, 'revision') ?? 'empty';
      if (curRev !== revision) throw new Error('表情索引已变更，请刷新后再试');
      const reserved = hasTargetFolder
        ? new Set((db.prepare('SELECT file FROM stickers').all() as Array<{ file: string }>).map(r => r.file))
        : new Set<string>();
      const movedBackups: Array<{ srcAbs: string; dstAbs: string }> = [];
      let promoted = 0;
      const nextRev = nextRevision();
      db.exec('BEGIN IMMEDIATE');
      try {
        const getStmt = db.prepare('SELECT * FROM stickers WHERE file = ?');
        const updStmt = db.prepare('UPDATE stickers SET status = ? WHERE file = ?');
        const delStmt = db.prepare('DELETE FROM stickers WHERE file = ?');
        const unblkStmt = db.prepare('DELETE FROM blocked_hashes WHERE sha256 = ?');
        for (const rawFile of files) {
          const parts = parseImagePath(rawFile);
          if (!parts) continue;
          const file = parts.join('/');
          const rawRow = getStmt.get(file) as RawStickerRow | undefined;
          const existing = rawRow ? rowToRecord(rawRow) : undefined;
          if (!existing || (existing.status === 'library') !== moving) continue;
          if (moving && folderOf(file) === targetFolder) continue;
          if (moving && (!stickersDir || !statLocalUnder(stickersDir, parts).ok)) throw new Error('表情文件缺失，请刷新后再试');
          if (targetFolder !== undefined && stickersDir && folderOf(file) !== targetFolder
              && statLocalUnder(stickersDir, parts).ok) {
            const movedPhys = this.movePhysicalFile(stickersDir, parts, targetFolder, reserved);
            movedBackups.push({ srcAbs: movedPhys.srcAbs, dstAbs: movedPhys.dstAbs });
            delStmt.run(file);
            upsertRecord(db, { ...existing, file: movedPhys.newFile, status: 'library' });
          } else {
            updStmt.run('library', file);
          }
          if (!moving) unblkStmt.run(existing.sha256);
          promoted++;
        }
        if (promoted > 0) {
          setMeta(db, 'source', 'sqlite');
          setMeta(db, 'revision', nextRev);
        }
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        for (let i = movedBackups.length - 1; i >= 0; i--) {
          try { renameSync(movedBackups[i].dstAbs, movedBackups[i].srcAbs); } catch { /* ignore */ }
        }
        throw e;
      }
      return { promoted, revision: promoted > 0 ? nextRev : curRev };
    });
    if (out.promoted > 0) this.invalidateStealCache();
    return out;
  }

  block(revision: unknown, filesInput: unknown, reason = 'manual', retainFile = false): { blocked: number; revision: string } {
    if (typeof revision !== 'string') throw new Error('缺少索引版本号');
    const files = Array.isArray(filesInput) ? filesInput.filter((f): f is string => typeof f === 'string') : [];
    if (!files.length) return { blocked: 0, revision };
    const stickersDir = resolveStickersDir(this.botDir, false);
    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const curRev = getMeta(db, 'revision') ?? 'empty';
      if (curRev !== revision) throw new Error('表情索引已变更，请刷新后再试');
      let blocked = 0;
      const nextRev = nextRevision();
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        const getStmt = db.prepare('SELECT sha256, file_id FROM stickers WHERE file = ?');
        const blkStmt = db.prepare('INSERT INTO blocked_hashes(sha256, file_id, reason, blocked_at) VALUES(?, ?, ?, ?) ON CONFLICT(sha256) DO UPDATE SET blocked_at = excluded.blocked_at, reason = excluded.reason');
        const updStmt = db.prepare('UPDATE stickers SET status = ? WHERE file = ?');
        const delStmt = db.prepare('DELETE FROM stickers WHERE file = ?');
        for (const rawFile of files) {
          const parts = parseImagePath(rawFile);
          if (!parts) continue;
          const file = parts.join('/');
          const row = getStmt.get(file) as { sha256: string; file_id: string | null } | undefined;
          if (!row) continue;
          blkStmt.run(row.sha256, row.file_id ?? null, reason, now);
          // 偷图目录内的拒绝项直接清盘省空间，哈希仍永久留在 blocked_hashes 防重偷。
          if (!retainFile && file.startsWith('_stolen/') && stickersDir) {
            removeLocalUnder(stickersDir, parts);
            delStmt.run(file);
          } else {
            updStmt.run('blocked', file);
          }
          blocked++;
        }
        if (blocked > 0) {
          setMeta(db, 'source', 'sqlite');
          setMeta(db, 'revision', nextRev);
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return { blocked, revision: blocked > 0 ? nextRev : curRev };
    });
    if (out.blocked > 0) this.invalidateStealCache();
    return out;
  }

  emptyTrash(revision: unknown): StickerClearResult {
    return this.clearByStatus('trash', revision);
  }

  clearCandidates(revision: unknown): StickerClearResult {
    return this.clearByStatus('candidate', revision);
  }

  private clearByStatus(status: 'trash' | 'candidate', revision: unknown, selected?: Set<string>): StickerClearResult {
    if (typeof revision !== 'string') throw new Error('缺少索引版本号');
    const stickersDir = resolveStickersDir(this.botDir, false);
    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      const result = { removed: 0, deleted: 0, missing: 0, failed: 0, revision };
      db.exec('BEGIN IMMEDIATE');
      try {
        if ((getMeta(db, 'revision') ?? 'empty') !== revision) throw new Error('表情索引已变更，请刷新后再试');
        const rows = db.prepare('SELECT file FROM stickers WHERE status = ?').all(status) as Array<{ file: string }>;
        const del = db.prepare('DELETE FROM stickers WHERE status=? AND file=?');
        for (const { file } of rows) {
          if (selected && !selected.has(file)) continue;
          const parts = parseImagePath(file);
          const outcome = parts && stickersDir ? removeLocalUnder(stickersDir, parts) : 'failed';
          result[outcome]++;
          if (outcome === 'failed') continue;
          del.run(status, file);
          result.removed++;
        }
        if (result.removed) {
          result.revision = nextRevision();
          setMeta(db, 'source', 'sqlite');
          setMeta(db, 'revision', result.revision);
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return result;
    });
    if (out.removed > 0) this.invalidateStealCache();
    return out;
  }

  /** 默认补标取 50 张；显式选择按勾选顺序入队，文件读取失败也要在明细中列出。 */
  targetsForAutoTag(
    mode: 'untagged' | 'fill-missing' | 'single' | 'files',
    opts?: { file?: string; files?: string[]; maxCount?: number },
  ): StickerRecord[] {
    const cap = Math.max(1, Math.min(50, opts?.maxCount ?? 50));
    const { items } = this.readState();
    const stickersDir = resolveStickersDir(this.botDir, false);
    const existsOnDisk = (rec: StickerRecord) => {
      const parts = parseImagePath(rec.file);
      return !!(stickersDir && parts && statLocalUnder(stickersDir, parts).ok);
    };
    if (mode === 'single') {
      const parts = parseImagePath(opts?.file);
      if (!parts) return [];
      const file = parts.join('/');
      const hit = items.find(i => i.file === file);
      return hit && existsOnDisk(hit) ? [hit] : [];
    }
    if (mode === 'files') {
      const wanted = new Set((opts?.files ?? []).map(f => parseImagePath(f)?.join('/')).filter((x): x is string => Boolean(x)));
      const byFile = new Map(items.map(i => [i.file, i]));
      return [...wanted].slice(0, Math.min(MAX_ITEMS, opts?.maxCount ?? cap))
        .map(f => byFile.get(f)).filter((i): i is StickerRecord => !!i && (i.status === 'library' || i.status === 'candidate'));
    }
    return items.filter(i => {
      if (i.status !== 'library' || !existsOnDisk(i)) return false;
      if (mode === 'untagged') return i.tags.length === 0;
      return i.tags.length === 0 || !i.desc || isOmittedStickerDesc(i.desc);
    }).slice(0, cap);
  }

  /** 批量合并 AI 打标结果：默认护手写（onlyFilled），NSFW 自动封禁并留哈希。 */
  applyAutoTags(
    patches: readonly AutoTagPatch[],
    opts: { overwrite?: boolean; promoteSafe?: boolean; outcomes?: Map<string, 'success' | 'blocked'>; originals?: Map<string, StickerRecord> } = {},
  ): { updated: number; blocked: number; promoted: number; revision: string } {
    if (!patches.length) return { updated: 0, blocked: 0, promoted: 0, revision: this.readState().revision };
    const stickersDir = resolveStickersDir(this.botDir, false);
    this.flushPendingSeen();
    const out = this.withDb(true, db => {
      let updated = 0;
      let blocked = 0;
      let promoted = 0;
      const now = Date.now();
      const nextRev = nextRevision();
      db.exec('BEGIN IMMEDIATE');
      try {
        const getStmt = db.prepare('SELECT * FROM stickers WHERE file = ?');
        const blkStmt = db.prepare('INSERT INTO blocked_hashes(sha256, file_id, reason, blocked_at) VALUES(?, ?, ?, ?) ON CONFLICT(sha256) DO UPDATE SET blocked_at = excluded.blocked_at, reason = excluded.reason');
        const delStmt = db.prepare('DELETE FROM stickers WHERE file = ?');

        for (const p of patches) {
          const parts = parseImagePath(p.file);
          if (!parts) continue;
          const file = parts.join('/');
          const rawRow = getStmt.get(file) as RawStickerRow | undefined;
          const cur = rawRow ? rowToRecord(rawRow) : undefined;
          if (!cur) continue;
          const original = opts.originals?.get(file);
          if (original && (cur.sha256 !== original.sha256 || cur.status !== original.status
            || cur.taggedAt !== original.taggedAt || cur.desc !== original.desc || cur.avoid !== original.avoid
            || cur.tone !== original.tone || JSON.stringify(cur.tags) !== JSON.stringify(original.tags)
            || JSON.stringify(cur.cues) !== JSON.stringify(original.cues))) continue;

          if (p.tone === 'nsfw') {
            blkStmt.run(cur.sha256, cur.fileId ?? null, 'nsfw', now);
            if (file.startsWith('_stolen/') && stickersDir) {
              removeLocalUnder(stickersDir, parts);
              delStmt.run(file);
            } else {
              upsertRecord(db, { ...cur, status: 'blocked', taggedAt: now });
            }
            opts.outcomes?.set(file, 'blocked');
            blocked++;
            continue;
          }

          const validMoods = p.moods.filter(isMood).slice(0, 2);
          const aiCustom = normalizeList(p.tags.filter(t => !isMood(t)), MAX_TAGS, MAX_TAG_CHARS, false);
          const aiCues = normalizeList(p.cues, MAX_CUES, MAX_CUE_CHARS, false);
          const aiDesc = normalizeTextField(p.desc, MAX_DESC_CHARS, false, '描述');
          if (isOmittedStickerDesc(aiDesc)) continue;
          const aiAvoid = normalizeTextField(p.avoid, MAX_AVOID_CHARS, false, '禁发提醒');
          const aiTone: StickerTone = TONE_SET.has(p.tone) ? (p.tone as StickerTone) : 'neutral';

          const overwrite = opts.overwrite === true;
          const curDescValid = Boolean(cur.desc && !isOmittedStickerDesc(cur.desc));
          const nextTags = overwrite || cur.tags.length === 0
            ? [...new Set([...validMoods, ...aiCustom])].slice(0, MAX_TAGS)
            : cur.tags;
          const nextCues = overwrite
            ? (aiCues.length ? aiCues : undefined)
            : (cur.cues && cur.cues.length > 0 ? cur.cues : (aiCues.length ? aiCues : undefined));
          const nextDesc = overwrite || !curDescValid ? aiDesc : cur.desc;
          const nextAvoid = overwrite || !cur.avoid ? aiAvoid : cur.avoid;
          const nextTone = overwrite || cur.taggedAt === 0 ? aiTone : cur.tone;

          let nextStatus: StickerStatus = cur.status;
          if (opts.promoteSafe && cur.status === 'candidate' && (nextTone === 'cute' || nextTone === 'neutral') && nextTags.some(isMood)) {
            nextStatus = 'library';
            promoted++;
          }

          upsertRecord(db, {
            ...cur,
            status: nextStatus,
            tags: nextTags,
            cues: nextCues,
            desc: nextDesc,
            avoid: nextAvoid,
            tone: nextTone,
            taggedAt: now,
          });
          opts.outcomes?.set(file, 'success');
          updated++;
        }
        if (updated > 0 || blocked > 0) {
          setMeta(db, 'source', 'sqlite');
          setMeta(db, 'revision', nextRev);
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return { updated, blocked, promoted, revision: (updated > 0 || blocked > 0) ? nextRev : (getMeta(db, 'revision') ?? 'empty') };
    });
    if (out.updated > 0 || out.blocked > 0) this.invalidateStealCache();
    return out;
  }

  /** 旁路偷图极速内存查重：命中黑名单返回 blocked，命中已有记录内存累加 seen_count 并 5s 批量落盘。 */
  checkStealKnown(opts: { fileId?: string; sha256?: string }, nowMs = Date.now()): {
    action: 'blocked' | 'seen' | 'new';
    file?: string;
    status?: StickerStatus;
    seenCount?: number;
  } {
    this.ensureStealCache();
    const normFid = normalizeStickerFileId(opts.fileId);
    if (opts.sha256 && this.blockedSha.has(opts.sha256)) return { action: 'blocked' };
    if (opts.fileId && this.blockedFileId.has(opts.fileId)) return { action: 'blocked' };
    if (normFid && this.blockedFileId.has(normFid)) return { action: 'blocked' };
    const entry = (opts.sha256 ? this.shaIndex.get(opts.sha256) : undefined)
      ?? (opts.fileId ? this.fileIdIndex.get(opts.fileId) : undefined)
      ?? (normFid ? this.fileIdIndex.get(normFid) : undefined);
    if (!entry) return { action: 'new' };
    if (entry.status === 'blocked') return { action: 'blocked' };
    const nextSeen = this.queueSeenBump(entry, nowMs, normFid ?? opts.fileId);
    return {
      action: 'seen',
      file: entry.file,
      status: entry.status,
      seenCount: nextSeen,
    };
  }

  /**
   * 两阶段纯本地视觉查重（零大模型）：
   * 第一闸在内存扫 64-bit dHash/pHash（同动静类型，< 0.4ms）；
   * 第二闸仅对初筛命中项读盘比对 32x32 RGB 像素差异，防止同角色系列表情误合并。
   */
  async findVisualDuplicate(
    buf: Buffer,
    mime: StickerMime,
    fp: VisualFingerprint,
    fileId?: string,
    nowMs = Date.now(),
  ): Promise<{
    action: 'blocked' | 'seen' | 'new';
    file?: string;
    status?: StickerStatus;
    seenCount?: number;
  }> {
    await this.ensureVisualBackfilled();
    const candD = parseHex64(fp.dhash);
    const candP = parseHex64(fp.phash);
    if (candD === undefined || candP === undefined) return { action: 'new' };

    const isAnim = mime === 'image/gif';
    const stage1Hits: VisualCacheEntry[] = [];
    for (const entry of this.visualEntries.values()) {
      if (entry.animated !== isAnim || entry.status === 'trash') continue;
      if (isVisualStage1Match(candD, candP, entry.dhash, entry.phash)) {
        stage1Hits.push(entry);
      }
    }
    if (!stage1Hits.length) return { action: 'new' };

    stage1Hits.sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);
    const candRgb = await computeRgb32(buf);

    for (const hit of stage1Hits) {
      const parts = parseImagePath(hit.file);
      if (!parts) continue;
      const existBuf = readStickerFile(this.botDir, parts, MAX_IMAGE_BYTES);
      if (!existBuf) continue;
      try {
        const existRgb = await computeRgb32(existBuf);
        if (!isVisualStage2Duplicate(candRgb, existRgb)) continue;
      } catch {
        continue;
      }
      if (hit.status === 'blocked') return { action: 'blocked' };
      const cacheEntry = this.fileIndex.get(hit.file);
      const nextSeen = cacheEntry ? this.queueSeenBump(cacheEntry, nowMs, fileId) : 2;
      return {
        action: 'seen',
        file: hit.file,
        status: hit.status,
        seenCount: nextSeen,
      };
    }
    return { action: 'new' };
  }

  /** 将已通过物理三闸的偷图落盘至 _stolen/ 并进入 candidate 候选池，超限按 LRU 滚入 trash。 */
  ingestStolen(opts: {
    data: Buffer;
    sha256: string;
    fileId?: string;
    dhash?: string;
    phash?: string;
    initialSeenCount?: number;
    mime: StickerMime;
    width: number;
    height: number;
    sourceScope: string;
    maxCandidates: number;
    nowMs?: number;
  }): { status: 'added' | 'seen' | 'blocked'; file?: string; seenCount: number } {
    const now = opts.nowMs ?? Date.now();
    const pre = this.checkStealKnown({ fileId: opts.fileId, sha256: opts.sha256 }, now);
    if (pre.action === 'blocked') return { status: 'blocked', seenCount: 0 };
    if (pre.action === 'seen') return { status: 'seen', file: pre.file, seenCount: pre.seenCount ?? 1 };

    const stickersDir = resolveStickersDir(this.botDir, true);
    if (!stickersDir) throw new Error('无法访问表情包目录');
    const stolenDir = join(stickersDir, '_stolen');
    if (!existsSync(stolenDir)) mkdirSync(stolenDir);
    if (lstatSync(stolenDir).isSymbolicLink()) throw new Error('偷图目录不允许为符号链接');

    const ext = extForMime(opts.mime);
    const file = `_stolen/${opts.sha256.slice(0, 16)}.${ext}`;
    const absFile = join(stickersDir, '_stolen', `${opts.sha256.slice(0, 16)}.${ext}`);
    if (!existsSync(absFile)) {
      writeFileSync(absFile, opts.data, { flag: 'wx' });
    }

    const cap = Math.max(1, Math.min(500, Math.trunc(opts.maxCandidates)));
    const initialSeen = Math.max(1, Math.trunc(opts.initialSeenCount ?? 1));
    this.flushPendingSeen();
    this.withDb(true, db => {
      const nextRev = nextRevision();
      db.exec('BEGIN IMMEDIATE');
      try {
        upsertRecord(db, {
          file,
          sha256: opts.sha256,
          fileId: opts.fileId,
          ...(isValidHex64(opts.dhash) ? { dhash: opts.dhash } : {}),
          ...(isValidHex64(opts.phash) ? { phash: opts.phash } : {}),
          mime: opts.mime,
          width: opts.width,
          height: opts.height,
          bytes: opts.data.length,
          status: 'candidate',
          tags: [],
          tone: 'neutral',
          seenCount: initialSeen,
          useCount: 0,
          sourceScope: opts.sourceScope,
          firstSeenAt: now,
          lastSeenAt: now,
          lastUsedAt: 0,
          taggedAt: 0,
        });
        // 候选池超限时将最久未见的滚入 trash
        const cands = db.prepare('SELECT file FROM stickers WHERE status = ? ORDER BY last_seen_at DESC').all('candidate') as Array<{ file: string }>;
        if (cands.length > cap) {
          const toTrash = db.prepare('UPDATE stickers SET status = ?, last_seen_at = ? WHERE file = ?');
          for (const extra of cands.slice(cap)) {
            toTrash.run('trash', now, extra.file);
          }
        }
        // 自动清理超过 30 天的回收站文件
        const expired = db.prepare('SELECT file FROM stickers WHERE status = ? AND last_seen_at < ?').all('trash', now - TRASH_TTL_MS) as Array<{ file: string }>;
        if (expired.length) {
          const del = db.prepare('DELETE FROM stickers WHERE file = ?');
          for (const ex of expired) {
            const parts = parseImagePath(ex.file);
            if (parts) removeLocalUnder(stickersDir, parts);
            del.run(ex.file);
          }
        }
        setMeta(db, 'source', 'sqlite');
        setMeta(db, 'revision', nextRev);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    });
    this.invalidateStealCache();
    return { status: 'added', file, seenCount: initialSeen };
  }

  getItem(fileInput: unknown): { revision: string; item: StickerViewItem | null } {
    const { revision, items } = this.readState();
    const parts = parseImagePath(fileInput);
    if (!parts) return { revision, item: null };
    const file = parts.join('/');
    const rec = items.find(i => i.file === file);
    if (!rec) return { revision, item: null };
    const stickersDir = resolveStickersDir(this.botDir, false);
    const st = stickersDir ? statLocalUnder(stickersDir, parts) : { ok: false as const };
    return {
      revision,
      item: {
        file: rec.file,
        name: parts[parts.length - 1],
        folder: folderOf(rec.file),
        sha256: rec.sha256,
        mime: rec.mime,
        size: st.ok ? st.size : (rec.bytes ?? 0),
        missing: !st.ok,
        status: rec.status,
        tags: [...rec.tags],
        cues: rec.cues ? [...rec.cues] : [],
        desc: rec.desc ?? '',
        avoid: rec.avoid ?? '',
        tone: rec.tone,
        pinned: rec.pinned === true,
        seenCount: rec.seenCount,
        useCount: rec.useCount,
        lastUsedAt: rec.lastUsedAt,
        taggedAt: rec.taggedAt,
      },
    };
  }

  panel<T>(method: string, args: unknown[], t: T): Promise<unknown> | unknown {
    if (method === 'list') {
      const query = isRecord(args[0]) ? (args[0] as StickerListQuery) : undefined;
      return this.list(query, t);
    }
    if (method === 'item') return this.getItem(args[0]);
    if (method === 'thumbs') return this.thumbs(args[0]);
    if (method === 'save') return this.save(args[0], args[1], args[2]);
    if (method === 'scan') return this.scan();
    if (method === 'pruneMissing') return this.pruneMissing(args[0]);
    if (method === 'promote') return this.promote(args[0], args[1], args[2]);
    if (method === 'block') return this.block(args[0], args[1], typeof args[2] === 'string' ? args[2] : 'manual');
    if (method === 'emptyTrash') return this.emptyTrash(args[0]);
    if (method === 'clearCandidates') return this.clearCandidates(args[0]);
    if (method === 'createFolder') return this.createFolder(args[0], args[1]);
    if (method === 'saveFolderMeta') return this.saveFolderMeta(args[0], args[1]);
    if (method === 'moveSticker') return this.moveSticker(args[0], args[1], args[2]);
    if (method === 'batch') return this.batch(args[0], args[1], args[2], args[3]);
    throw new Error('Unknown method');
  }
}
