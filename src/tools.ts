import { homedir } from 'node:os';
import type { ToolDef, ToolOutcome } from 'cortico/core/types.ts';
import { isRecord, redact } from './normalize.ts';
import { isMood, MOODS, type Mood } from './stickers.ts';

export const SKIP_REACTS = ['like', 'heart', 'laugh', 'doge', 'ok', 'party', 'hug'] as const;
export type SkipReact = (typeof SKIP_REACTS)[number];
export const SKIP_REACT_EMOJI_ID: Readonly<Record<SkipReact, string>> = {
  like: '76', heart: '66', laugh: '182', doge: '179', ok: '124', party: '320', hug: '49',
};
export function isSkipReact(value: unknown): value is SkipReact {
  return typeof value === 'string' && (SKIP_REACTS as readonly string[]).includes(value);
}

const HOST_HOME = homedir();
const SCENE_PREFIX_IMITATE_RE = /^m\d+\s+(?:\d{2}-\d{2}\s+)?\d{2}:\d{2}\s+(?:本号|p\d+)\s*:\s*/u;
const EXTERNAL_URL_RE = /(?:(?:https?|ftp|ws|wss):\/\/(?!(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|\b))[^\s/$.?#].[^\s]*|\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+)/i;
const OUTBOUND_SECRET_RE = /(?:\bsk-[A-Za-z0-9_-]{12,}\b|\beyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\b|\bbearer\s+\S+|\b(?:authorization|cookie|set-cookie|access[_-]?token|api[_-]?key|token|password|secret|CORTICO_\w*TOKEN)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&]+))/i;
const OUTBOUND_LEAK_RE = /(?:<\/?(?:think|thinking|reasoning|analysis|tool_call|function_call)\b|\{\s*"(?:qqmote_|mote_)[\w]*"\s*:|^(?:\{\s*"error"\s*:|(?:GenerationError|ProviderError|APIError):|Traceback \(most recent call last\):))/i;

export function sanitizeOutboundReply(raw: string): string {
  return normalizeReplyText(raw, MAX_REPLY_LINES).replace(SCENE_PREFIX_IMITATE_RE, '').trim();
}

export function hasOutboundSecretOrLink(text: string): 'leak' | 'link_or_secret' | undefined {
  const withoutInlineCode = text.replace(/`[^`\n]+`/g, ' ');
  if (OUTBOUND_LEAK_RE.test(withoutInlineCode)) return 'leak';
  if (/\[CQ:/i.test(text) || EXTERNAL_URL_RE.test(text) || OUTBOUND_SECRET_RE.test(text)) return 'link_or_secret';
  if (HOST_HOME && HOST_HOME.length >= 6 && text.toLowerCase().includes(HOST_HOME.toLowerCase())) return 'link_or_secret';
  return undefined;
}

export const LIMIT = 500;
export const MAX_REPLY_LINES = 8;
export const AMBIENT_REPLY_LIMIT = 90;
export const AMBIENT_REJECT_LIMIT = 220;
export const CASUAL_REPLY_LIMIT = 220;
const SKIP_REASON_LIMIT = 64;
const SEARCH_QUERY_LIMIT = 40;
const PROACTIVE_TARGET_LIMIT = 64;
export type SummaryRange = 'today' | 'yesterday' | '7d';
export type ProactiveTargetFilter = 'all' | 'group' | 'dm';
export type ProactiveTargetKind = 'group' | 'dm';

export interface ReplyBudget {
  maxChars: number;
  maxLines: number;
  rejectOver?: number;
  label: string;
}

/** 保留合理多行分段（如短列表/代码），同时压平多余空行并限制最大行数防刷屏。 */
export function normalizeReplyText(raw: string, maxLines = MAX_REPLY_LINES): string {
  const unified = raw.replace(/\r\n?/g, '\n').replace(/\t+/g, ' ');
  const lines = unified.split('\n').map(line => line.replace(/[ ]+$/g, ''));
  const compact: string[] = [];
  let blankRun = 0;
  for (const line of lines) {
    if (!line.trim()) {
      if (compact.length && blankRun === 0) compact.push('');
      blankRun++;
      continue;
    }
    blankRun = 0;
    compact.push(line);
  }
  while (compact.length && !compact[compact.length - 1].trim()) compact.pop();
  if (!compact.length) return '';
  if (maxLines <= 1) {
    return compact.map(l => l.trim()).filter(Boolean).join(' ').replace(/ {2,}/g, ' ').trim();
  }
  if (compact.length <= maxLines) return compact.join('\n').trim();
  const head = compact.slice(0, maxLines - 1);
  const tail = compact.slice(maxLines - 1).map(l => l.trim()).filter(Boolean).join(' ');
  return [...head, tail].join('\n').trim();
}

/** 优先在自然句界平滑截断，避免生硬腰斩半个词或留孤立标点。 */
export function trimAtSentenceBoundary(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  const minCut = Math.max(12, Math.floor(maxChars * 0.45));
  const strongStop = new Set(['。', '！', '？', '!', '?', '~', '～', '…', '\n']);
  const softStop = new Set(['；', ';', '，', ',']);
  for (let i = maxChars - 1; i >= minCut; i--) {
    if (strongStop.has(chars[i])) {
      return chars.slice(0, i + 1).join('').trim();
    }
  }
  for (let i = maxChars - 2; i >= minCut; i--) {
    if (softStop.has(chars[i])) {
      return `${chars.slice(0, i).join('').trim()}…`;
    }
  }
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('').trim()}…`;
}

/** 按对话场景返回出站上限预算：群聊与私聊统一放开至工具声明的 500 字 / 8 行上限，不再凭关键词腰斩模型回复；旁听仅拦截超 220 字失控长文，不做静默半句截断。 */
export function replyBudgetFor(_triggerText: string, mode: 'group' | 'dm' | 'ambient'): ReplyBudget {
  if (mode === 'ambient') {
    return { maxChars: AMBIENT_REJECT_LIMIT, maxLines: 2, rejectOver: AMBIENT_REJECT_LIMIT, label: '旁听插话' };
  }
  return { maxChars: LIMIT, maxLines: MAX_REPLY_LINES, label: mode === 'dm' ? '私聊' : '群聊' };
}

export function applyReplyBudget(
  text: string,
  budget: ReplyBudget,
): { ok: true; text: string; trimmed: boolean } | { ok: false; error: string } {
  const normalized = normalizeReplyText(text, budget.maxLines);
  if (!normalized) return { ok: false, error: '未发送：回复内容为空' };
  const len = Array.from(normalized).length;
  if (budget.rejectOver && len > budget.rejectOver) {
    return { ok: false, error: `未发送：${budget.label}过长（${len} 字，限 ${budget.maxChars} 字内）` };
  }
  if (len <= budget.maxChars) {
    return { ok: true, text: normalized, trimmed: false };
  }
  return { ok: true, text: trimAtSentenceBoundary(normalized, budget.maxChars), trimmed: true };
}

export const QQMOTE_TOOL_DECLS = [{
  name: 'qqmote_reply',
  description: '回复当前群聊或私聊触发句并结束本轮。若需要画图、查记录或记忆，请先调用对应工具或同轮并列调用，切勿只口头答应而不调工具。配图间隔至少两条已确认文字；遇冲突、关闭或缺图只发文字。',
  tags: ['speak'],
  barrierAfter: true, endsTurn: true, interruptible: true,
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      turn: { type: 'string', description: '当前现场头的 turn' },
      text: { type: 'string', minLength: 1, maxLength: LIMIT, description: '回复正文，不含链接或消息代码。提人用发言人昵称或“刚才说……的那位”，动作描写也不用 p8、m3 等内部编号。' },
      sticker: { type: 'string', enum: MOODS, description: '可选，随文字附一张本地表情' },
      stickerFolder: { type: 'string', maxLength: 32, description: '可选，限定从指定角色或用途目录选图（需配合 sticker 使用）' },
    },
    required: ['turn', 'text'],
  },
}, {
  name: 'qqmote_skip',
  description: '决定本轮不发言并直接结束。适用于对方明显在找本号的另一位使用者、话题无关、插话突兀、已有人答完或避免多机器人互刷。',
  tags: ['flow'],
  barrierAfter: true, endsTurn: true, interruptible: true,
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      turn: { type: 'string', description: '当前现场头的 turn' },
      reason: { type: 'string', maxLength: SKIP_REASON_LIMIT, description: '可选，简短说明保持沉默的原因' },
      conflict: { type: 'boolean', description: '仅当本轮发言确实直接辱骂你或明确要求你停止发言时填 true，不含引用、玩笑或针对他人。冲突时不要贴表情。' },
      react: { type: 'string', enum: SKIP_REACTS, description: '可选，不发文字仅贴一个轻量表情' },
    },
    required: ['turn'],
  },
}, {
  name: 'qqmote_summary',
  description: '只读查看本群今天、昨天或近 7 天已整理的阶段聊天摘要。仅在被问及总结或回顾较早讨论时调用。',
  tags: ['read'],
  interruptible: true,
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      turn: { type: 'string', description: '当前现场头的 turn' },
      range: { type: 'string', enum: ['today', 'yesterday', '7d'], description: '时间范围，默认 today' },
    },
    required: ['turn'],
  },
}, {
  name: 'qqmote_search',
  description: '只读检索本群近 7 天文字聊天记录（不含图片）。用于核实较早聊过的人、事或外号；query 与 speaker 都留空时返回本群归档时间范围与总条数。',
  tags: ['read'],
  interruptible: true,
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      turn: { type: 'string', description: '当前现场头的 turn' },
      query: { type: 'string', maxLength: SEARCH_QUERY_LIMIT, description: '关键词（可选）' },
      speaker: { type: 'string', maxLength: SEARCH_QUERY_LIMIT, description: '发言人昵称片段（可选）' },
      days: { type: 'integer', minimum: 1, maximum: 7, description: '回溯天数（1-7，默认 7）' },
      limit: { type: 'integer', minimum: 1, maximum: 15, description: '最多返回条数（1-15，默认 8）' },
    },
    required: ['turn'],
  },
}, {
  name: 'qqmote_targets',
  description: '查看已授权主动发 QQ 消息的群聊与好友名单（群名/群号、备注/昵称/QQ号）。',
  tags: ['read'],
  interruptible: true,
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      kind: { type: 'string', enum: ['all', 'group', 'dm'], description: '筛选类型，默认 all' },
      query: { type: 'string', maxLength: SEARCH_QUERY_LIMIT, description: '可选，按名称或号码过滤' },
    },
  },
}, {
  name: 'qqmote_send',
  description: '主动向 QQ 群或好友发消息（非 QQ 现场用；现场回复用 qqmote_reply）。target 填已授权群号、QQ号、群名或备注/昵称。',
  tags: ['act'],
  interruptible: true,
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      target: { type: 'string', minLength: 1, maxLength: PROACTIVE_TARGET_LIMIT, description: '群号、QQ号、群名或好友备注/昵称' },
      targetType: { type: 'string', enum: ['group', 'dm'], description: '可选：group/dm；重名或未加白名单号码时必填' },
      text: { type: 'string', minLength: 1, maxLength: LIMIT, description: '纯文本正文，不含链接或消息代码' },
      sticker: { type: 'string', enum: MOODS, description: '可选，附本地表情' },
      stickerFolder: { type: 'string', maxLength: 32, description: '可选，限定表情目录（配 sticker）' },
    },
    required: ['target', 'text'],
  },
}] as const satisfies readonly Omit<ToolDef, 'handler'>[];

export function failed(text: string): ToolOutcome { return { failed: true, text }; }

export interface StickerFolderHint {
  name: string;
  description?: string;
}

function buildStickerFolderProperty(folders?: readonly StickerFolderHint[]): Record<string, unknown> {
  if (!folders?.length) return QQMOTE_TOOL_DECLS[0].parameters.properties.stickerFolder;
  const names = folders.map(f => f.name);
  const prefix = '可选，限定表情分类（需配 sticker）：';
  const parts: string[] = [];
  let len = [...prefix].length;
  for (const f of folders) {
    const brief = f.description ? [...f.description].slice(0, 18).join('') : '';
    const piece = brief ? `${f.name}(${brief})` : f.name;
    const add = (parts.length ? 1 : 0) + [...piece].length;
    if (len + add > 240) {
      const bareAdd = (parts.length ? 1 : 0) + [...f.name].length;
      if (len + bareAdd <= 240) {
        parts.push(f.name);
        len += bareAdd;
      }
      continue;
    }
    parts.push(piece);
    len += add;
  }
  return {
    type: 'string',
    enum: names,
    description: parts.length ? `${prefix}${parts.join('、')}` : QQMOTE_TOOL_DECLS[0].parameters.properties.stickerFolder.description,
  };
}

export function replyTool(
  send: (turn: string, text: string, signal?: AbortSignal, sticker?: Mood, stickerFolder?: string, attachments?: string[]) => Promise<ToolOutcome>,
  stickerFolders?: readonly StickerFolderHint[],
  allowAttachments = false,
): ToolDef {
  const baseDecl = QQMOTE_TOOL_DECLS[0];
  const baseProps = {
    ...baseDecl.parameters.properties,
    ...(stickerFolders?.length ? { stickerFolder: buildStickerFolderProperty(stickerFolders) } : {}),
    ...(allowAttachments
      ? {
          attachments: {
            type: 'array' as const,
            maxItems: 4,
            items: { type: 'string' as const, maxLength: 16 },
            description: '可选，本轮允许发送的短引用附件（A1..An / P1..Pn，最多 4 件）',
          },
        }
      : {}),
  };
  const parameters = {
    ...baseDecl.parameters,
    properties: baseProps,
  };
  return {
    ...baseDecl,
    parameters,
    async handler(args, { signal }) {
      if (!isRecord(args) || Object.keys(args).some(key => key !== 'turn' && key !== 'text' && key !== 'sticker' && key !== 'stickerFolder' && !(allowAttachments && key === 'attachments'))
          || (args.sticker !== undefined && !isMood(args.sticker))
          || (args.stickerFolder !== undefined && (typeof args.stickerFolder !== 'string' || [...args.stickerFolder.trim()].length > 32))
          || (allowAttachments && args.attachments !== undefined && (!Array.isArray(args.attachments) || args.attachments.length > 4 || !args.attachments.every(x => typeof x === 'string' && /^[AP]\d+$/.test(x))))
          || typeof args.turn !== 'string' || typeof args.text !== 'string') return failed('未发送：参数无效');
      const text = sanitizeOutboundReply(args.text);
      const issue = hasOutboundSecretOrLink(text);
      if (issue === 'leak') return failed('未发送：内容含内部标记或错误回显');
      if (!text || Array.from(text).length > LIMIT || issue === 'link_or_secret') {
        return failed('未发送：需要 1–500 字纯文本，不含外链、凭证或消息代码');
      }
      if (signal?.aborted) return failed('未发送：已取消');
      const rawFolder = typeof args.stickerFolder === 'string' ? args.stickerFolder.trim() : '';
      const stickerFolder = args.sticker && rawFolder ? rawFolder : undefined;
      const refs = allowAttachments && Array.isArray(args.attachments) ? (args.attachments as string[]) : undefined;
      return send(args.turn, text, signal, args.sticker, stickerFolder, refs);
    },
  };
}

export function skipTool(skip: (turn: string, reason?: string, signal?: AbortSignal, react?: SkipReact, conflict?: boolean) => Promise<ToolOutcome> | ToolOutcome): ToolDef {
  return {
    ...QQMOTE_TOOL_DECLS[1],
    async handler(args, { signal }) {
      if (!isRecord(args) || Object.keys(args).some(key => key !== 'turn' && key !== 'reason' && key !== 'react' && key !== 'conflict')
          || (args.conflict !== undefined && typeof args.conflict !== 'boolean')
          || typeof args.turn !== 'string'
          || (args.reason !== undefined && typeof args.reason !== 'string')
          || (args.react !== undefined && !isSkipReact(args.react))) return failed('未跳过：参数无效');
      if (signal?.aborted) return failed('未跳过：已取消');
      const raw = typeof args.reason === 'string' ? redact(args.reason).trim().replace(/[\r\n\t]+/g, ' ') : '';
      const reason = raw ? Array.from(raw).slice(0, SKIP_REASON_LIMIT).join('') : undefined;
      return skip(args.turn, reason, signal, args.conflict ? undefined : args.react, args.conflict);
    },
  };
}

export function summaryTool(
  readSummary: (turn: string, range: SummaryRange, signal?: AbortSignal) => Promise<ToolOutcome> | ToolOutcome,
): ToolDef {
  return {
    ...QQMOTE_TOOL_DECLS[2],
    async handler(args, { signal }) {
      if (!isRecord(args) || Object.keys(args).some(k => k !== 'turn' && k !== 'range')
          || typeof args.turn !== 'string') return failed('未查询：参数无效');
      const range = args.range === undefined ? 'today' : args.range;
      if (range !== 'today' && range !== 'yesterday' && range !== '7d') return failed('未查询：range 须为 today/yesterday/7d');
      if (signal?.aborted) return failed('未查询：已取消');
      return readSummary(args.turn, range, signal);
    },
  };
}

export function searchTool(
  search: (
    turn: string,
    opts: { query?: string; speaker?: string; days?: number; limit?: number },
    signal?: AbortSignal,
  ) => Promise<ToolOutcome> | ToolOutcome,
): ToolDef {
  return {
    ...QQMOTE_TOOL_DECLS[3],
    async handler(args, { signal }) {
      const allowed = new Set(['turn', 'query', 'speaker', 'days', 'limit']);
      if (!isRecord(args) || Object.keys(args).some(k => !allowed.has(k)) || typeof args.turn !== 'string') {
        return failed('未检索：参数无效');
      }
      if ((args.query !== undefined && typeof args.query !== 'string')
          || (args.speaker !== undefined && typeof args.speaker !== 'string')
          || (args.days !== undefined && (typeof args.days !== 'number' || !Number.isSafeInteger(args.days) || args.days < 1 || args.days > 7))
          || (args.limit !== undefined && (typeof args.limit !== 'number' || !Number.isSafeInteger(args.limit) || args.limit < 1 || args.limit > 15))) {
        return failed('未检索：参数范围无效');
      }
      if (signal?.aborted) return failed('未检索：已取消');
      const query = typeof args.query === 'string' ? [...redact(args.query).trim()].slice(0, SEARCH_QUERY_LIMIT).join('') : undefined;
      const speaker = typeof args.speaker === 'string' ? [...redact(args.speaker).trim()].slice(0, SEARCH_QUERY_LIMIT).join('') : undefined;
      return search(args.turn, { query: query || undefined, speaker: speaker || undefined, days: args.days, limit: args.limit }, signal);
    },
  };
}

export function targetsTool(
  listTargets: (
    opts: { kind: ProactiveTargetFilter; query?: string },
    signal?: AbortSignal,
  ) => Promise<ToolOutcome> | ToolOutcome,
): ToolDef {
  return {
    ...QQMOTE_TOOL_DECLS[4],
    async handler(args, { signal }) {
      const allowed = new Set(['kind', 'query']);
      if (args !== undefined && (!isRecord(args) || Object.keys(args).some(k => !allowed.has(k)))) {
        return failed('未查询：参数无效');
      }
      const rawKind = isRecord(args) ? args.kind : undefined;
      const kind: ProactiveTargetFilter = rawKind === undefined ? 'all' : (rawKind === 'all' || rawKind === 'group' || rawKind === 'dm' ? rawKind : (() => '' as ProactiveTargetFilter)());
      if (!kind) return failed('未查询：kind 须为 all / group / dm');
      const rawQuery = isRecord(args) ? args.query : undefined;
      if (rawQuery !== undefined && typeof rawQuery !== 'string') return failed('未查询：query 须为文本');
      if (signal?.aborted) return failed('未查询：已取消');
      const query = typeof rawQuery === 'string' ? [...redact(rawQuery).trim()].slice(0, SEARCH_QUERY_LIMIT).join('') : undefined;
      return listTargets({ kind, query: query || undefined }, signal);
    },
  };
}

export function proactiveSendTool(
  send: (
    opts: {
      target: string;
      targetType?: ProactiveTargetKind;
      text: string;
      sticker?: Mood;
      stickerFolder?: string;
    },
    signal?: AbortSignal,
  ) => Promise<ToolOutcome>,
  stickerFolders?: readonly StickerFolderHint[],
): ToolDef {
  const baseDecl = QQMOTE_TOOL_DECLS[5];
  const parameters = {
    ...baseDecl.parameters,
    properties: {
      ...baseDecl.parameters.properties,
      ...(stickerFolders?.length ? { stickerFolder: buildStickerFolderProperty(stickerFolders) } : {}),
    },
  };
  return {
    ...baseDecl,
    parameters,
    async handler(args, { signal }) {
      const allowed = new Set(['target', 'targetType', 'text', 'sticker', 'stickerFolder']);
      if (!isRecord(args) || Object.keys(args).some(key => !allowed.has(key))
          || typeof args.target !== 'string'
          || (args.targetType !== undefined && args.targetType !== 'group' && args.targetType !== 'dm')
          || typeof args.text !== 'string'
          || (args.sticker !== undefined && !isMood(args.sticker))
          || (args.stickerFolder !== undefined && (typeof args.stickerFolder !== 'string' || [...args.stickerFolder.trim()].length > 32))) {
        return failed('未发送：参数无效');
      }
      const target = args.target.replace(/[\r\n\t]+/g, ' ').trim();
      if (!target || [...target].length > PROACTIVE_TARGET_LIMIT) {
        return failed('未发送：请填写有效的目标群号、QQ号、群名或好友昵称');
      }
      const text = sanitizeOutboundReply(args.text);
      const issue = hasOutboundSecretOrLink(text);
      if (issue === 'leak') return failed('未发送：内容含内部标记或错误回显');
      if (!text || Array.from(text).length > LIMIT || issue === 'link_or_secret') {
        return failed('未发送：需要 1–500 字纯文本，不含外链、凭证或消息代码');
      }
      if (signal?.aborted) return failed('未发送：已取消');
      const rawFolder = typeof args.stickerFolder === 'string' ? args.stickerFolder.trim() : '';
      const stickerFolder = args.sticker && rawFolder ? rawFolder : undefined;
      return send({
        target,
        targetType: args.targetType,
        text,
        sticker: args.sticker,
        stickerFolder,
      }, signal);
    },
  };
}
