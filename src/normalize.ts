import { formatFaceSegment, formatMfaceSegment } from './qface-map.ts';
import { repeatKey, type RepeatView } from './repetition.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function idOf(value: unknown, signed = false): string | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return;
  const id = String(value);
  if (/^-?[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && (signed || !id.startsWith('-'))) return id;
}

export type Reason = 'mention' | 'name' | 'reply' | 'dm' | 'ambient' | 'followup';
export interface LineImageSlot {
  /** 1-based ordinary image slot within this single message (1..4). */
  slot: number;
  /** Valid HTTPS URL; empty string when the original image segment lacked a valid URL (still occupies slot). */
  url: string;
  fileId?: string;
}

export interface LineMedia {
  part: number;
  ordinal?: number;
  type: 'image' | 'record' | 'video' | 'file';
  url: string;
  /** OneBot image 协议子类型（如 1=动画表情、7/11=收藏表情；0=普通图片） */
  subType?: number;
  /** OneBot 商城/收藏表情 ID */
  emojiId?: string;
  /** 从 QQ CDN URL 抠出的恒定 fileid（忽略轮换 rkey），供下载前查重 */
  fileId?: string;
}

/** Pure protocol-field check: only emojiId non-empty or subType != 0 counts as protocol sticker. */
export function isProtocolStickerMeta(meta: { subType?: number; emojiId?: string }): boolean {
  if (meta.emojiId) return true;
  return meta.subType !== undefined && meta.subType !== 0;
}

export interface Line {
  /** 仅在冻结群聊现场的副本上设置，不读取协议同名字段。 */
  groupContext?: { linked: ReadonlySet<string>; recent?: string; quote?: string };
  archivedMedia?: boolean;
  repeat?: RepeatView;
  originalTextKey?: string;
  repeatQuote?: { view: RepeatView; text: string };
  id: string;
  atMs: number;
  sender: string;
  label: string;
  parts: Array<string | { at: string }>;
  called: boolean;
  mention: boolean;
  reply?: string;
  intact: boolean;
  bot?: boolean;
  shared?: boolean;
  /** Complete author text before the shared-account card write veto. Never restored from history. */
  partnerComplete?: true;
  ignored?: boolean;
  sharedPeer?: boolean;
  peerBot?: string;
  media?: LineMedia[];
  imageSlots?: LineImageSlot[];
  totalOrdinaryImages?: number;
  imageSlotsTruncated?: boolean;
  forwards?: { part: number; id: string }[];
  /** 内部标记：合成通知轮（拍一拍/入群迎新），发送时不挂 [CQ:reply] 引用。 */
  noReplyQuote?: boolean;
  /** 内部标记：出站首气泡前置 @ 指定成员 QQ 号。 */
  mentionTarget?: string;
  /** 内部标记：群聊发言人角色提示（仅用于初始化，查询时优先实时 verifyGroupAdminRealtime）。 */
  senderRole?: 'owner' | 'admin' | 'member';
  /** 内部标记：LLM 通知轮不注入历史上下文。 */
  noContext?: boolean;
}

function readProtobufVarint(buf: Buffer, offset: number): { value: bigint; next: number } | undefined {
  let value = 0n;
  let shift = 0n;
  let i = offset;
  while (i < buf.length && shift <= 63n) {
    const byte = buf[i++];
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, next: i };
    shift += 7n;
  }
  return undefined;
}

/** 解析 QQ NT CDN URL 的 base64url Protobuf fileid，提取恒定内容指纹 field 2（20 字节 SHA-1）。 */
export function decodeQqNtFileIdSha1(fid: string): string | undefined {
  const trimmed = fid.trim();
  if (trimmed.length < 24 || trimmed.length > 256 || !/^[A-Za-z0-9+/_=-]+$/.test(trimmed)) return;
  const standard = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (standard.length % 4)) % 4;
  let buf: Buffer;
  try {
    buf = Buffer.from(standard + '='.repeat(pad), 'base64');
  } catch {
    return;
  }
  if (buf.length < 22) return;
  let i = 0;
  let fieldsSeen = 0;
  while (i < buf.length && fieldsSeen < 64) {
    const tag = readProtobufVarint(buf, i);
    if (!tag) return;
    i = tag.next;
    fieldsSeen++;
    const fieldNo = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);
    if (fieldNo <= 0) return;
    if (wireType === 0) {
      const val = readProtobufVarint(buf, i);
      if (!val) return;
      i = val.next;
    } else if (wireType === 1) {
      if (i + 8 > buf.length) return;
      i += 8;
    } else if (wireType === 2) {
      const lenVar = readProtobufVarint(buf, i);
      if (!lenVar || lenVar.value > BigInt(buf.length - lenVar.next)) return;
      const len = Number(lenVar.value);
      i = lenVar.next;
      if (fieldNo === 2 && len === 20) {
        return `sha1:${buf.subarray(i, i + 20).toString('hex')}`;
      }
      i += len;
    } else if (wireType === 5) {
      if (i + 4 > buf.length) return;
      i += 4;
    } else {
      return;
    }
  }
  return;
}

/** 将历史原样存储的 QQ NT fileid 归一为恒定 sha1:<40hex> 键，供内存索引向后兼容查重。 */
export function normalizeStickerFileId(raw?: string): string | undefined {
  if (!raw) return;
  const trimmed = raw.trim();
  if (!trimmed) return;
  if (trimmed.startsWith('sha1:')) return trimmed;
  return decodeQqNtFileIdSha1(trimmed) ?? trimmed;
}

export function extractQqFileId(rawUrl: string, rawFile?: string): string | undefined {
  if (rawUrl && URL.canParse(rawUrl)) {
    try {
      const u = new URL(rawUrl);
      const fid = u.searchParams.get('fileid') ?? u.searchParams.get('file_id');
      if (fid && fid.length >= 8 && fid.length <= 256 && !/\s/.test(fid)) {
        return decodeQqNtFileIdSha1(fid) ?? fid;
      }
      const m = /[/-]([0-9a-f]{32})(?:[-./]|$)/i.exec(u.pathname);
      if (m) return m[1].toLowerCase();
    } catch {
      // 回落到 data.file 提取
    }
  }
  if (rawFile) {
    const fm = /(?:^|[\\/_-])([0-9a-f]{32})(?:[._-]|$)/i.exec(rawFile.trim());
    if (fm) return fm[1].toLowerCase();
  }
}

function imageStickerMeta(data: Record<string, unknown>, url: string): Pick<LineMedia, 'subType' | 'emojiId' | 'fileId'> {
  const rawSub = data.sub_type ?? data.subType;
  const parsedSub = typeof rawSub === 'number'
    ? rawSub
    : (typeof rawSub === 'string' && /^-?\d+$/.test(rawSub.trim()) ? Number(rawSub.trim()) : undefined);
  const subType = parsedSub !== undefined && Number.isSafeInteger(parsedSub) ? parsedSub : undefined;
  const rawEmoji = data.emoji_id ?? data.emojiId;
  const emojiId = typeof rawEmoji === 'string' && rawEmoji.trim()
    ? rawEmoji.trim().slice(0, 64)
    : (typeof rawEmoji === 'number' && Number.isSafeInteger(rawEmoji) && rawEmoji > 0 ? String(rawEmoji) : undefined);
  const rawFile = typeof data.file === 'string' ? data.file : undefined;
  const fileId = extractQqFileId(url, rawFile);
  return {
    ...(subType !== undefined ? { subType } : {}),
    ...(emojiId ? { emojiId } : {}),
    ...(fileId ? { fileId } : {}),
  };
}

function forwardIdOf(data: Record<string, unknown>): string | undefined {
  const raw = data.id ?? data.resid ?? data.res_id;
  if (typeof raw !== 'string' && typeof raw !== 'number') return;
  const id = String(raw).trim();
  if (!id || id.length > 256 || /[\s\u0000-\u001f\u007f-\u009f]/.test(id)) return;
  return id;
}

const MEDIA = new Map([
  ['image', '[图片]'], ['face', '[表情]'], ['record', '[语音]'], ['video', '[视频]'],
  ['file', '[文件]'], ['forward', '[转发]'], ['json', '[卡片]'], ['xml', '[卡片]'],
]);

const CARD_JSON_MAX_BYTES = 32_768;
const CARD_SUMMARY_MAX_CHARS = 64;

function cleanCardField(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return redact(raw)
    .replace(/\[CQ:[^\]]*\]/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractBvId(obj: Record<string, unknown>): string | undefined {
  for (const key of ['qqdocurl', 'jumpUrl', 'url', 'musicUrl']) {
    const val = obj[key];
    if (typeof val !== 'string') continue;
    const match = /\b(BV[0-9A-Za-z]{10})\b/.exec(val);
    if (match) return match[1];
  }
}

/** 零联网提取 QQ JSON 分享卡片的来源、标题与 B 站 BV 号；严格脱敏、去链接、限 64 字且不赋予唤醒/写卡权限。 */
export function summarizeJsonCard(data: Record<string, unknown>): string {
  const raw = data.data;
  if (typeof raw !== 'string' || !raw.trim() || raw.length > CARD_JSON_MAX_BYTES) return '[卡片]';
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return '[卡片]'; }
  if (!isRecord(parsed)) return '[卡片]';

  let source = '';
  let title = '';
  let desc = '';
  let bvId: string | undefined;

  if (isRecord(parsed.meta)) {
    const ordered: Record<string, unknown>[] = [];
    const seen = new Set<unknown>();
    for (const key of ['detail_1', 'news', 'music', 'video', 'data']) {
      const entry = parsed.meta[key];
      if (isRecord(entry) && !seen.has(entry)) {
        seen.add(entry);
        ordered.push(entry);
      }
    }
    for (const entry of Object.values(parsed.meta).slice(0, 3)) {
      if (isRecord(entry) && !seen.has(entry)) {
        seen.add(entry);
        ordered.push(entry);
      }
    }
    for (const box of ordered) {
      if (!bvId) bvId = extractBvId(box);
      const t = cleanCardField(box.title);
      const d = cleanCardField(box.desc);
      const tag = cleanCardField(box.tag);
      if (t || d || tag) {
        if (tag && t) {
          source = tag;
          title = t;
          desc = d;
        } else if (t && d && [...t].length <= 12 && [...d].length > [...t].length) {
          // 小程序卡片（如 detail_1: title="哔哩哔哩", desc="视频标题"）
          source = t;
          title = d;
        } else {
          source = tag;
          title = t || d;
          desc = t && d ? d : '';
        }
        break;
      }
    }
  }

  if (!title) {
    const prompt = cleanCardField(parsed.prompt).replace(/^\[(?:QQ小程序|分享|卡片|链接)\]\s*/u, '').trim();
    if (prompt) title = prompt;
  }

  if (!title && !source) return '[卡片]';
  const safeSource = [...source].slice(0, 12).join('');
  let body = title;
  if (desc && desc !== title && !title.includes(desc) && !desc.includes(title)) {
    body = `${title} - ${desc}`;
  }
  const bvSuffix = bvId && !body.includes(bvId) ? ` (${bvId})` : '';
  const bodyBudget = Math.max(12, CARD_SUMMARY_MAX_CHARS - [...bvSuffix].length);
  const bodyChars = [...body];
  const clippedBody = bodyChars.length > bodyBudget
    ? `${bodyChars.slice(0, bodyBudget - 1).join('')}…`
    : body;
  const label = safeSource ? `卡片·${safeSource}` : '卡片';
  const inner = `${clippedBody}${bvSuffix}`.trim();
  return inner ? `[${label}: ${inner}]` : `[${label}]`;
}

export function redact(text: string): string {
  return text
    .replace(/\b(?:authorization|cookie|set-cookie)["']?\s*:[^\r\n]*/gi, '[凭证]')
    .replace(/\b(?:bearer\s+\S+|sk-[\w-]{8,}|(?:access[_-]?token|api[_-]?key|token|password|secret|CORTICO_\w*TOKEN)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&]+))/gi, '[凭证]')
    .replace(/(?:[a-z]:[\\/]users[\\/]|\/(?:home|Users)\/)[^\s]+/gi, '[本地路径]')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\p{Cs}]/gu, ' ');
}

/** 只有 message 的真实段参与判定。raw_message、昵称及转发内文都不提供唤醒权限。 */
export function normalize(event: Record<string, unknown>, group: string, self: string, wakeWords = '', owner?: string): Line | undefined {
  const sender = idOf(event.user_id);
  const shared = sender === self && !!owner;
  if ((event.post_type !== 'message' && !(shared && event.post_type === 'message_sent'))
    || event.message_type !== 'group' || idOf(event.group_id) !== group
    || event.anonymous != null || (event.sub_type !== undefined && event.sub_type !== 'normal')
    || (event.self_id !== undefined && idOf(event.self_id) !== self)
    || !Array.isArray(event.message) || !Number.isSafeInteger(event.time)) return;
  const id = idOf(event.message_id, true);
  if (!id || !sender || (sender === self && !shared)) return;
  const profile = isRecord(event.sender) ? event.sender : {};
  if (profile.user_id !== undefined && idOf(profile.user_id) !== sender) return;
  const label = [profile.card, profile.nickname].find(v => typeof v === 'string' && v.trim() && v.trim() !== sender);
  const senderRole = profile.role === 'owner' || profile.role === 'admin' || profile.role === 'member'
    ? profile.role
    : undefined;
  const line: Line = {
    id, sender: shared ? `shared:${self}` : sender, atMs: Number(event.time) * 1000,
    label: Array.from(redact(shared ? owner! : String(label ?? '群友'))).slice(0, 16).join(''),
    ...(shared ? { shared: true } : {}),
    ...(senderRole ? { senderRole } : {}),
    parts: [], called: false, mention: false, intact: true,
  };
  const words = typeof wakeWords === 'string' ? wakeWords.split(/[,，]/).map(s => s.trim()).filter(Boolean) : [];
  let remaining = 900;
  let ordinal = 0;
  let ordinaryImageCount = 0;
  let truncated = false;
  if (event.truncated === true) line.imageSlotsTruncated = true;
  let text = '';
  const flush = () => {
    if (!text) return;
    const safe = redact(text).replace(/\[CQ:[^\]]*\]/gi, '[文本段]');
    if (safe !== text) line.intact = false;
    // 裁剪前判定完整称呼，避免剪掉末尾的呼叫，或把半个英文单词误认为呼叫。
    if (!line.called) line.called = words.some(word => matches(safe, word));
    const chars = Array.from(safe);
    if (chars.length > remaining) truncated = true;
    if (remaining) line.parts.push(chars.slice(0, remaining).join(''));
    remaining = Math.max(0, remaining - chars.length);
    text = '';
  };
  for (const segment of event.message) {
    if (!isRecord(segment) || typeof segment.type !== 'string' || !isRecord(segment.data)) return;
    const { type, data } = segment;
    if (type === 'text' && typeof data.text === 'string') {
      text += data.text;
      continue;
    }
    flush();
    if (type === 'reply') {
      const id = idOf(data.id, true);
      if (!id || line.reply) return;
      line.reply = id;
      continue;
    }
    if (type === 'at' && idOf(data.qq) === self) line.mention = true;
    if (type === 'image') {
      const rawUrl = typeof data.url === 'string' ? data.url : '';
      const validUrl = rawUrl.length > 0 && rawUrl.length <= 4096 ? rawUrl : '';
      const imgMeta = imageStickerMeta(data, validUrl);
      if (!isProtocolStickerMeta(imgMeta)) {
        ordinaryImageCount++;
        line.totalOrdinaryImages = ordinaryImageCount;
        if (ordinaryImageCount <= 4) {
          (line.imageSlots ??= []).push({
            slot: ordinaryImageCount,
            url: validUrl,
            ...(imgMeta.fileId ? { fileId: imgMeta.fileId } : {}),
          });
        }
      }
    }
    if (!remaining || line.parts.length >= 48) { truncated = true; continue; }
    if (type === 'at') {
      const target = idOf(data.qq);
      if (!target && data.qq !== 'all') line.intact = false;
      line.parts.push(target === self ? '@你' : target ? { at: target } : data.qq === 'all' ? '@全体' : '[提及]');
    } else {
      line.intact = false;
      if (type === 'image' || type === 'record' || type === 'video' || type === 'file') {
        ordinal++;
        if (typeof data.url === 'string' && data.url && data.url.length <= 4096 && (line.media?.length ?? 0) < 12) {
          (line.media ??= []).push({
            part: line.parts.length,
            ordinal,
            type,
            url: data.url,
            ...(type === 'image' ? imageStickerMeta(data, data.url) : {}),
          });
        }
      } else if (type === 'forward') {
        const fid = forwardIdOf(data);
        if (fid && (line.forwards?.length ?? 0) < 2) {
          (line.forwards ??= []).push({ part: line.parts.length, id: fid });
        }
      }
      line.parts.push(
        type === 'json' ? summarizeJsonCard(data)
        : type === 'face' ? formatFaceSegment(data)
        : type === 'mface' ? formatMfaceSegment(data)
        : (MEDIA.get(type) ?? '[其他消息]'),
      );
    }
    remaining = Math.max(0, remaining - 6);
  }
  // 纯文字即使在现场被裁剪，也只按完整原文判同。原文不进入附加元数据。
  const original = text;
  flush();
  if ((!line.intact || truncated) && original.trim() && event.message.every(s => s.type === 'text')) {
    line.originalTextKey = repeatKey(original);
  }
  if (truncated) {
    line.intact = false;
    line.parts.push('[截断]');
  }
  if (!line.parts.length && !line.reply) return;
  // 共号号主消息保留 called/mention 供可选的 wakeOnOwner 判定，但 intact 恒为 false（不具备写普通卡权限）。
  if (shared) {
    if (line.intact && event.message.every(s => s.type === 'text')) line.partnerComplete = true;
    line.intact = false;
  }
  return line;
}

function matches(text: string, word: string): boolean {
  if (!/^[a-z0-9_]+$/i.test(word)) return text.includes(word);
  return new RegExp(`\\b${word}\\b`, 'i').test(text);
}

export function wakeReason(
  line: Line,
  wakeOnReply: boolean,
  sent: Pick<ReadonlySet<string>, 'has'>,
  quotedShared = false,
  allowOwnerWake = false,
): Reason | undefined {
  if (line.bot || line.ignored) return;
  if (line.shared) {
    if (!allowOwnerWake) return;
    if (line.called) return line.mention ? 'mention' : 'name';
    if (line.mention) return 'mention';
    if (wakeOnReply === true && line.reply && sent.has(line.reply)) return 'reply';
    return;
  }
  if (line.called) return line.mention ? 'mention' : 'name';
  // QQ 引用回复会自动附带对原消息作者的 @；若引用的是共号号主发言且未点名机器人，视为找号主本人。
  if (line.mention && !(quotedShared && line.reply)) return 'mention';
  if (wakeOnReply === true && line.reply && sent.has(line.reply)) return 'reply';
}

/** 标准化私聊消息；仅允许白名单 peer 进入。共号发出的消息仅作上文不唤醒。 */
export function normalizePrivate(event: Record<string, unknown>, peer: string, self: string, owner?: string): Line | undefined {
  const sender = idOf(event.user_id);
  const shared = sender === self && !!owner;
  if ((event.post_type !== 'message' && !(shared && event.post_type === 'message_sent'))
    || event.message_type !== 'private'
    || (event.self_id !== undefined && idOf(event.self_id) !== self)
    || !Array.isArray(event.message) || !Number.isSafeInteger(event.time)) return;
  const targetPeer = shared ? idOf(event.target_id) : sender;
  if (targetPeer !== peer || !sender || (sender === self && !shared)) return;
  const id = idOf(event.message_id, true);
  if (!id) return;
  const profile = isRecord(event.sender) ? event.sender : {};
  if (profile.user_id !== undefined && idOf(profile.user_id) !== sender) return;
  const label = [profile.remark, profile.nickname].find(v => typeof v === 'string' && v.trim() && v.trim() !== sender);
  const line: Line = {
    id, sender: shared ? `shared:${self}` : sender, atMs: Number(event.time) * 1000,
    label: Array.from(redact(shared ? owner! : String(label ?? '好友'))).slice(0, 16).join(''),
    ...(shared ? { shared: true } : {}),
    parts: [], called: false, mention: false, intact: true,
  };
  let remaining = 900;
  let ordinal = 0;
  let ordinaryImageCount = 0;
  let truncated = false;
  if (event.truncated === true) line.imageSlotsTruncated = true;
  let text = '';
  const flush = () => {
    if (!text) return;
    const safe = redact(text).replace(/\[CQ:[^\]]*\]/gi, '[文本段]');
    if (safe !== text) line.intact = false;
    const chars = Array.from(safe);
    if (chars.length > remaining) truncated = true;
    if (remaining) line.parts.push(chars.slice(0, remaining).join(''));
    remaining = Math.max(0, remaining - chars.length);
    text = '';
  };
  for (const segment of event.message) {
    if (!isRecord(segment) || typeof segment.type !== 'string' || !isRecord(segment.data)) return;
    const { type, data } = segment;
    if (type === 'text' && typeof data.text === 'string') { text += data.text; continue; }
    flush();
    if (type === 'reply') {
      const rid = idOf(data.id, true);
      if (!rid || line.reply) return;
      line.reply = rid;
      continue;
    }
    if (type === 'image') {
      const rawUrl = typeof data.url === 'string' ? data.url : '';
      const validUrl = rawUrl.length > 0 && rawUrl.length <= 4096 ? rawUrl : '';
      const imgMeta = imageStickerMeta(data, validUrl);
      if (!isProtocolStickerMeta(imgMeta)) {
        ordinaryImageCount++;
        line.totalOrdinaryImages = ordinaryImageCount;
        if (ordinaryImageCount <= 4) {
          (line.imageSlots ??= []).push({
            slot: ordinaryImageCount,
            url: validUrl,
            ...(imgMeta.fileId ? { fileId: imgMeta.fileId } : {}),
          });
        }
      }
    }
    if (!remaining || line.parts.length >= 48) { truncated = true; continue; }
    line.intact = false;
    if (type === 'image' || type === 'record' || type === 'video' || type === 'file') {
      ordinal++;
      if (typeof data.url === 'string' && data.url && data.url.length <= 4096 && (line.media?.length ?? 0) < 12) {
        (line.media ??= []).push({
          part: line.parts.length,
          ordinal,
          type,
          url: data.url,
          ...(type === 'image' ? imageStickerMeta(data, data.url) : {}),
        });
      }
    } else if (type === 'forward') {
      const fid = forwardIdOf(data);
      if (fid && (line.forwards?.length ?? 0) < 2) {
        (line.forwards ??= []).push({ part: line.parts.length, id: fid });
      }
    }
    line.parts.push(
      type === 'json' ? summarizeJsonCard(data)
      : type === 'face' ? formatFaceSegment(data)
      : type === 'mface' ? formatMfaceSegment(data)
      : (MEDIA.get(type) ?? '[其他消息]'),
    );
    remaining = Math.max(0, remaining - 6);
  }
  flush();
  if (truncated) { line.intact = false; line.parts.push('[截断]'); }
  if (!line.parts.length && !line.reply) return;
  if (shared) line.intact = line.mention = line.called = false;
  return line;
}
