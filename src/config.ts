import type { ConfigGroup, ConfigProperty } from 'cortico/core/types.ts';
import type zh from './locales/zh.json';
import type { Line } from './normalize.ts';
import { parseActiveHours } from './active-hours.ts';
import { isAllowedRemoteSignatureUrl, isAllowedVisionApiUrl } from './signature.ts';
import { isStickerTagBatchSize, STICKER_TAG_BATCH } from './sticker-batch.ts';
import {
  applyLimitPresetToLimits, DEFAULT_LIMITS, detectLimitPreset, LIMIT_KEYS, LIMIT_RANGES,
  resolveEffectiveGroupLimits, resolveGroupLimits, serializeGroupLimits,
  type ConcreteLimitPresetId, type GroupLimitOverride, type LimitKey, type LimitPresetId, type Limits,
} from './limit-presets.ts';

export {
  applyLimitPresetToLimits, DEFAULT_LIMITS, detectLimitPreset, LIMIT_KEYS, LIMIT_RANGES,
  resolveEffectiveGroupLimits, resolveGroupLimits, serializeGroupLimits,
  type ConcreteLimitPresetId, type GroupLimitOverride, type LimitKey, type LimitPresetId, type Limits,
};

export const QQMOTE_TOKEN = 'CORTICO_QQMOTE_TOKEN';
export const QQMOTE_VISION_KEY = 'CORTICO_QQMOTE_VISION_KEY';

// 数值配置与表单共用同一组边界；时间窗相互独立。
const ranges = LIMIT_RANGES;
const keys = LIMIT_KEYS;

export type StandardDeliveryMode = 'incremental' | 'compact';

export interface SceneConfig {
  maxLines: number;
  maxTokens: number;
  maxAgeHours: number;
  standardMode?: StandardDeliveryMode;
  splitBubbles?: boolean;
}

export type SplitPace = 'none' | 'fast' | 'normal' | 'slow';

export interface SplitConfig {
  enabled?: boolean;
  allowInSharedAccount?: boolean;
  maxParts?: number;
  pace?: SplitPace;
  maxTotalSec?: number;
}

export interface ResolvedSplitConfig {
  enabled: boolean;
  allowInSharedAccount: boolean;
  maxParts: number;
  pace: SplitPace;
  maxTotalSec: number;
}

export type NoticeReplyMode = 'off' | 'fixed' | 'llm';

export interface PokeConfig {
  mode: NoticeReplyMode;
  fixedReplies: string;
  llmPrompt: string;
  includeContext: boolean;
  allowDm: boolean;
  cooldownSec: number;
}

export interface WelcomeConfig {
  mode: NoticeReplyMode;
  groups: string;
  fixedReplies: string;
  llmPrompt: string;
  includeContext: boolean;
  mentionNewMember: boolean;
  cooldownSec: number;
}

export interface DmConfig {
  enabled: boolean;
  allowUsers: string;
  maxPer10Minutes: number;
  backfill: boolean;
}

export type ProactiveFilterMode = 'all' | 'custom';

export interface ProactiveConfig {
  enabled: boolean;
  filterMode: ProactiveFilterMode;
  allowGroups: string;
  allowUsers: string;
  allowUnlisted: boolean;
}

export interface AmbientConfig {
  enabled: boolean;
  groups: string;
  keywords: string;
  hours: string;
  cooldownMin: number;
  maxPerDay: number;
  minSpeakers: number;
  minMessages: number;
  fallbackChance: number;
  ownerQuietSec: number;
  settleMs: number;
  silentCooldownMin: number;
}

export interface ArchiveConfig {
  enabled: boolean;
  retentionDays: number;
}

export interface DigestConfig {
  enabled: boolean;
  groups: string;
  batchMessages: number;
  intervalMin: number;
  maxPerDay: number;
  maxGlobalPerDay: number;
}

export interface SharedBotPeerRule {
  userId: string;
  botName?: string;
  markers: string[];
  matchActionPrefix?: boolean;
}

export type SignaturePosition = 'prefix' | 'suffix';
export type SignatureMode = 'static' | 'random' | 'template';
export type SignatureSeparator = 'none' | 'space' | 'newline' | '' | ' ' | '\n';

export interface SignatureConfig {
  enabled: boolean;
  position: SignaturePosition;
  mode: SignatureMode;
  text: string;
  separator: 'none' | 'space' | 'newline';
  applyToDm: boolean;
  remoteUrl: string;
}

export const DEFAULT_STICKER_TEXT_GAP = 2;
export type StickerDeliveryMode = 'inline' | 'separate';
export type StickerAutoTagProvider = 'auto' | 'active' | 'custom';

export interface StickerAutoTagConfig {
  provider: StickerAutoTagProvider;
  apiBaseUrl: string;
  model: string;
  batchSize: number;
}

export interface StickerStealConfig {
  enabled: boolean;
  maxCandidates: number;
  autoPromoteMinSeen: number;
  minSeenToDownload: number;
  maxPerGroupPerHour: number;
  maxPerDay: number;
  maxStaticKb: number;
  maxGifKb: number;
  groups: string;
}

export interface StickersConfig {
  enabled: boolean;
  minTextGap: number;
  deliveryMode: StickerDeliveryMode;
  maxPerGroupPerDay: number;
  autoTag: StickerAutoTagConfig;
  steal: StickerStealConfig;
}

export interface PolicyConfig {
  defaultMuteMinutes?: number;
  deliveryReserve?: number;
}

export interface CatalogConfig {
  publicDir?: string;
  protectedDirs?: string[];
}

export interface MediaTransportSectionConfig {
  mode?: 'base64_ws' | 'shared_dir' | 'unavailable';
  sharedUploadDir?: string;
  remoteUploadPrefix?: string;
  nativeAudio?: boolean;
  nativeVideo?: boolean;
  allowDowngradeToFile?: boolean;
  isRemoteEndpoint?: boolean;
}

export interface QQMoteConfigSection {
  chatMode?: ''|'auto'|'standard'|'isolated'|'legacy';
  accessCode?:string;
  dedicatedLogin?:boolean;
  enabled: boolean;
  wsUrl: string;
  expectedSelfId: string;
  groupIds: string;
  listenGroups?: string[];
  sharedAccount: { enabled: boolean; label: string; wakeOnOwner?: boolean };
  media: { enabled: boolean };
  wakeWords: string;
  wakeOnReply: boolean;
  ignoreUsers?: string;
  sharedBotPeers?: string | SharedBotPeerRule[];
  backfill: boolean;
  stickers: {
    enabled: boolean;
    minTextGap?: number;
    deliveryMode?: StickerDeliveryMode;
    maxPerGroupPerDay?: number;
    autoTag?: Partial<StickerAutoTagConfig>;
    steal?: Partial<StickerStealConfig>;
  };
  limits: Limits;
  groupLimits?: string | Record<string, GroupLimitOverride>;
  scene?: SceneConfig;
  split?: SplitConfig;
  dm?: DmConfig;
  proactive?: Partial<ProactiveConfig>;
  ambient?: AmbientConfig;
  archive?: ArchiveConfig;
  digest?: DigestConfig;
  signature?: Partial<SignatureConfig>;
  poke?: Partial<PokeConfig>;
  welcome?: Partial<WelcomeConfig>;
  policy?: PolicyConfig;
  catalog?: CatalogConfig;
  mediaTransport?: MediaTransportSectionConfig;
}

export const DEFAULT_STANDARD_INITIAL_LINES = 15;

export const SCENE_DEFAULTS: SceneConfig = {
  maxLines: 80,
  maxTokens: 4800,
  maxAgeHours: 12,
  standardMode: 'incremental',
};

export const SPLIT_DEFAULTS: ResolvedSplitConfig = {
  enabled: true,
  allowInSharedAccount: false,
  maxParts: 3,
  pace: 'normal',
  maxTotalSec: 8,
};

export const POKE_DEFAULTS: PokeConfig = {
  mode: 'off',
  fixedReplies: '干嘛拍我呀~\n我在呢！\n别拍啦，脑袋要晕了~',
  llmPrompt: '群友{name}刚刚{action}了你！可以简短自然地回一句（30字以内），也可以选择沉默不回~',
  includeContext: false,
  allowDm: false,
  cooldownSec: 20,
};

export const WELCOME_DEFAULTS: WelcomeConfig = {
  mode: 'off',
  groups: '',
  fixedReplies: '欢迎 {name} 加入本群！\n欢迎新群友 {name}，进来随便坐~',
  llmPrompt: '新群友{name}刚加入本群{group}，可以简短冒泡欢迎一句（40字以内），也可以选择沉默~',
  includeContext: false,
  mentionNewMember: true,
  cooldownSec: 15,
};

export const DM_DEFAULTS: DmConfig = {
  enabled: false, allowUsers: '', maxPer10Minutes: 20, backfill: false,
};

export const PROACTIVE_DEFAULTS: ProactiveConfig = {
  enabled: true,
  filterMode: 'all',
  allowGroups: '',
  allowUsers: '',
  allowUnlisted: false,
};

export const AMBIENT_DEFAULTS: AmbientConfig = {
  enabled: false, groups: '', keywords: '', hours: '10:00-23:00',
  cooldownMin: 45, maxPerDay: 4, minSpeakers: 3, minMessages: 6,
  fallbackChance: 12, ownerQuietSec: 120, settleMs: 2500, silentCooldownMin: 10,
};

export const ARCHIVE_DEFAULTS: ArchiveConfig = {
  enabled: true,
  retentionDays: 7,
};

export const DIGEST_DEFAULTS: DigestConfig = {
  enabled: false,
  groups: '',
  batchMessages: 120,
  intervalMin: 180,
  maxPerDay: 6,
  maxGlobalPerDay: 24,
};

export const SIGNATURE_DEFAULTS: SignatureConfig = {
  enabled: false,
  position: 'suffix',
  mode: 'static',
  text: '',
  separator: 'none',
  applyToDm: false,
  remoteUrl: '',
};

export const STICKERS_AUTO_TAG_DEFAULTS: StickerAutoTagConfig = {
  provider: 'auto',
  apiBaseUrl: '',
  model: '',
  batchSize: STICKER_TAG_BATCH.defaultSize,
};

export const STICKERS_STEAL_DEFAULTS: StickerStealConfig = {
  enabled: false,
  maxCandidates: 300,
  autoPromoteMinSeen: 0,
  minSeenToDownload: 2,
  maxPerGroupPerHour: 6,
  maxPerDay: 40,
  maxStaticKb: 512,
  maxGifKb: 2048,
  groups: '',
};

export const STICKERS_DEFAULTS: StickersConfig = {
  enabled: false,
  minTextGap: DEFAULT_STICKER_TEXT_GAP,
  deliveryMode: 'inline',
  maxPerGroupPerDay: 24,
  autoTag: { ...STICKERS_AUTO_TAG_DEFAULTS },
  steal: { ...STICKERS_STEAL_DEFAULTS },
};

export const QQMOTE_DEFAULTS: QQMoteConfigSection = {
  chatMode:'auto',accessCode:'',dedicatedLogin:false,
  enabled: false, wsUrl: 'ws://127.0.0.1:3001', expectedSelfId: '', groupIds: '', wakeWords: '', wakeOnReply: true, ignoreUsers: '', sharedBotPeers: '',
  sharedAccount: { enabled: false, label: '号主', wakeOnOwner: false }, media: { enabled: true },
  backfill: true,
  stickers: {
    ...STICKERS_DEFAULTS,
    autoTag: { ...STICKERS_AUTO_TAG_DEFAULTS },
    steal: { ...STICKERS_STEAL_DEFAULTS },
  },
  limits: { ...DEFAULT_LIMITS },
  groupLimits: '',
  scene: { ...SCENE_DEFAULTS },
  split: { ...SPLIT_DEFAULTS },
  dm: { ...DM_DEFAULTS },
  proactive: { ...PROACTIVE_DEFAULTS },
  ambient: { ...AMBIENT_DEFAULTS },
  archive: { ...ARCHIVE_DEFAULTS },
  digest: { ...DIGEST_DEFAULTS },
  signature: { ...SIGNATURE_DEFAULTS },
  poke: { ...POKE_DEFAULTS },
  welcome: { ...WELCOME_DEFAULTS },
  policy: { defaultMuteMinutes: 30, deliveryReserve: 1 },
  catalog: { publicDir: '', protectedDirs: [] },
  mediaTransport: { mode: 'base64_ws', nativeAudio: true, nativeVideo: true, allowDowngradeToFile: false, isRemoteEndpoint: false },
};

export function parseIdList(raw: unknown): string[] {
  const entries = typeof raw === 'string'
    ? raw.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
    : Array.isArray(raw) ? raw : [];
  if (!entries.every(id => typeof id === 'string' && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)))) {
    throw new Error('请检查 QQ 号或群号列表格式');
  }
  return [...new Set(entries)];
}

const EMPTY_IDS: ReadonlySet<string> = new Set();
let cachedIgnoreKey: string | undefined;
let cachedIgnoreSet: ReadonlySet<string> = EMPTY_IDS;

/** 严格解析免唤醒黑名单 QQ 号集合（用于配置保存与启动前置校验）。 */
export function resolveIgnoreUsers(raw?: unknown): ReadonlySet<string> {
  if (raw === undefined || raw === null || raw === '') return EMPTY_IDS;
  if (typeof raw === 'string') {
    if (!raw.trim()) return EMPTY_IDS;
    if (raw === cachedIgnoreKey) return cachedIgnoreSet;
    const set = new Set(parseIdList(raw));
    cachedIgnoreKey = raw;
    cachedIgnoreSet = set;
    return set;
  }
  if (Array.isArray(raw)) return new Set(parseIdList(raw));
  throw new Error('请检查免唤醒黑名单 QQ 号格式');
}

/** 运行期热路径安全读取免唤醒黑名单；格式异常时容错为空集，不阻塞入站消息处理。 */
export function safeIgnoreUsers(raw?: unknown): ReadonlySet<string> {
  try { return resolveIgnoreUsers(raw); } catch { return EMPTY_IDS; }
}

const EMPTY_PEERS: ReadonlyMap<string, SharedBotPeerRule> = new Map();
let cachedPeerKey: string | undefined;
let cachedPeerMap: ReadonlyMap<string, SharedBotPeerRule> = EMPTY_PEERS;

/** 严格解析第三方共号 Bot 防互刷规则（支持配置 JSON 字符串或数组）。 */
export function resolveSharedBotPeers(raw?: unknown): SharedBotPeerRule[] {
  if (raw === undefined || raw === null || raw === '') return [];
  let list: unknown;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try { list = JSON.parse(trimmed); } catch { throw new Error('请检查第三方共号规则 JSON 格式'); }
  } else {
    list = raw;
  }
  if (!Array.isArray(list) || list.length > 64) throw new Error('第三方共号规则须为数组且不超过 64 条');
  const seen = new Set<string>();
  const out: SharedBotPeerRule[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('第三方共号规则项格式无效');
    const obj = item as Record<string, unknown>;
    const userId = typeof obj.userId === 'string' ? obj.userId.trim() : '';
    if (!/^[1-9]\d*$/.test(userId) || !Number.isSafeInteger(Number(userId))) {
      throw new Error('请检查第三方共号 QQ 号格式');
    }
    if (seen.has(userId)) throw new Error(`第三方共号 QQ 号重复：${userId}`);
    seen.add(userId);
    const botName = typeof obj.botName === 'string'
      ? [...obj.botName.trim().replace(/[\]\r\n\t]+/g, '')].slice(0, 16).join('')
      : '';
    const rawMarkers = Array.isArray(obj.markers)
      ? obj.markers
      : typeof obj.markers === 'string' ? obj.markers.split(/\r?\n/) : [];
    const markers = [...new Set(
      rawMarkers
        .filter((m): m is string => typeof m === 'string')
        .map(m => m.trim())
        .filter(Boolean)
        .map(m => [...m].slice(0, 64).join('')),
    )].slice(0, 12);
    const matchActionPrefix = obj.matchActionPrefix === true;
    if (!markers.length && !matchActionPrefix) {
      throw new Error(`第三方共号 ${userId} 请至少填写 1 条识别特征或开启括号动作起手`);
    }
    out.push({
      userId,
      ...(botName ? { botName } : {}),
      markers,
      ...(matchActionPrefix ? { matchActionPrefix: true } : {}),
    });
  }
  return out;
}

export function serializeSharedBotPeers(rules: readonly SharedBotPeerRule[]): string {
  return rules.length ? JSON.stringify(rules) : '';
}

export function safeSharedBotPeers(raw?: unknown): ReadonlyMap<string, SharedBotPeerRule> {
  if (raw === undefined || raw === null || raw === '') return EMPTY_PEERS;
  if (typeof raw === 'string') {
    if (raw === cachedPeerKey) return cachedPeerMap;
    try {
      const map = new Map(resolveSharedBotPeers(raw).map(r => [r.userId, r]));
      cachedPeerKey = raw;
      cachedPeerMap = map;
      return map;
    } catch {
      return EMPTY_PEERS;
    }
  }
  try {
    return new Map(resolveSharedBotPeers(raw).map(r => [r.userId, r]));
  } catch {
    return EMPTY_PEERS;
  }
}

const ACTION_PREFIX_RE = /^[（(][^）)\r\n]{1,16}[）)]/;

/** 只判断本句是否命中机器人特征，未命中不能证明操作者身份。 */
export function matchSharedBotPeer(line: Line, peers: ReadonlyMap<string, SharedBotPeerRule>): string | undefined {
  if (line.bot || line.shared || !peers.size) return undefined;
  const rule = peers.get(line.sender);
  if (!rule) return undefined;
  const plain = line.parts.filter((p): p is string => typeof p === 'string').join('');
  if (!plain.trim()) return undefined;
  const hitMarker = rule.markers.some(marker => marker && plain.includes(marker));
  const hitAction = rule.matchActionPrefix === true && ACTION_PREFIX_RE.test(plain.trim());
  if (!hitMarker && !hitAction) return undefined;
  return rule.botName || 'Bot';
}

export function tagPeerBot(line: Line, cfg: QQMoteConfigSection): void {
  if (line.shared || line.bot) return;
  const peers = safeSharedBotPeers(cfg.sharedBotPeers);
  if (peers.has(line.sender)) line.sharedPeer = true;
  const matched = matchSharedBotPeer(line, peers);
  if (matched) line.peerBot = matched;
  if (line.peerBot || safeIgnoreUsers(cfg.ignoreUsers).has(line.sender)) line.ignored = true;
}

function normalizeSeparator(raw: unknown): 'none' | 'space' | 'newline' {
  if (raw === undefined || raw === '' || raw === 'none') return 'none';
  if (raw === ' ' || raw === 'space') return 'space';
  if (raw === '\n' || raw === 'newline') return 'newline';
  throw new Error('请检查签名连接符选项');
}

export function resolveSignatureConfig(raw?: Partial<SignatureConfig>): SignatureConfig {
  const s = raw ?? {};
  const enabled = s.enabled === true;
  const position: SignaturePosition = s.position === 'prefix' ? 'prefix' : s.position === undefined || s.position === 'suffix' ? 'suffix' : (() => { throw new Error('请检查签名位置'); })();
  const mode: SignatureMode = s.mode === undefined || s.mode === 'static'
    ? 'static'
    : s.mode === 'random' || s.mode === 'template' ? s.mode : (() => { throw new Error('请检查签名模式'); })();
  const text = typeof s.text === 'string' ? s.text.slice(0, 2000) : '';
  const separator = normalizeSeparator(s.separator);
  const applyToDm = s.applyToDm === true;
  const remoteUrl = typeof s.remoteUrl === 'string' ? s.remoteUrl.trim() : '';
  if (remoteUrl && !isAllowedRemoteSignatureUrl(remoteUrl)) {
    throw new Error('外部签名接口仅支持 https:// 或本机 127.0.0.1/localhost');
  }
  return { enabled, position, mode, text, separator, applyToDm, remoteUrl };
}

export function safeSignatureConfig(raw?: Partial<SignatureConfig>): SignatureConfig {
  try { return resolveSignatureConfig(raw); } catch { return { ...SIGNATURE_DEFAULTS }; }
}

export function resolveStickerGap(raw?: { minTextGap?: unknown }): number {
  const val = raw?.minTextGap;
  if (val === undefined) return DEFAULT_STICKER_TEXT_GAP;
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0 || val > 5) {
    throw new Error('请检查本地表情连图间隔（0–5 条）');
  }
  return val;
}

export function resolveStickerConfig(raw?: QQMoteConfigSection['stickers']): StickersConfig {
  const s = raw ?? STICKERS_DEFAULTS;
  const enabled = s.enabled === true;
  const minTextGap = resolveStickerGap(s);
  const deliveryMode: StickerDeliveryMode = s.deliveryMode === undefined || s.deliveryMode === 'inline'
    ? 'inline'
    : s.deliveryMode === 'separate' ? 'separate' : (() => { throw new Error('请检查表情发送模式选项'); })();
  const maxPerGroupPerDay = s.maxPerGroupPerDay === undefined ? STICKERS_DEFAULTS.maxPerGroupPerDay : s.maxPerGroupPerDay;
  if (typeof maxPerGroupPerDay !== 'number' || !Number.isSafeInteger(maxPerGroupPerDay) || maxPerGroupPerDay < 0 || maxPerGroupPerDay > 200) {
    throw new Error('请检查单群每日表情上限（0–200）');
  }

  const rawTag = s.autoTag ?? {};
  const provider: StickerAutoTagProvider = rawTag.provider === undefined || rawTag.provider === 'auto'
    ? 'auto'
    : rawTag.provider === 'active' || rawTag.provider === 'custom'
      ? rawTag.provider
      : (() => { throw new Error('请检查表情自动打标模型来源'); })();
  const apiBaseUrl = typeof rawTag.apiBaseUrl === 'string' ? rawTag.apiBaseUrl.trim().slice(0, 512) : '';
  if (apiBaseUrl && !isAllowedVisionApiUrl(apiBaseUrl)) {
    throw new Error('独立视觉接口仅支持公网 https:// 或本机 127.0.0.1/localhost');
  }
  const model = typeof rawTag.model === 'string' ? rawTag.model.trim().slice(0, 128) : '';
  const batchSize = rawTag.batchSize === undefined ? STICKERS_AUTO_TAG_DEFAULTS.batchSize : rawTag.batchSize;
  if (!isStickerTagBatchSize(batchSize)) {
    throw new Error(`请检查自动打标每批张数（${STICKER_TAG_BATCH.min}–${STICKER_TAG_BATCH.max}）`);
  }

  const rawSteal = s.steal ?? {};
  const stealEnabled = rawSteal.enabled === true;
  const maxCandidates = rawSteal.maxCandidates === undefined ? STICKERS_STEAL_DEFAULTS.maxCandidates : rawSteal.maxCandidates;
  const autoPromoteMinSeen = rawSteal.autoPromoteMinSeen === undefined ? STICKERS_STEAL_DEFAULTS.autoPromoteMinSeen : rawSteal.autoPromoteMinSeen;
  const minSeenToDownload = rawSteal.minSeenToDownload === undefined ? STICKERS_STEAL_DEFAULTS.minSeenToDownload : rawSteal.minSeenToDownload;
  const maxPerGroupPerHour = rawSteal.maxPerGroupPerHour === undefined ? STICKERS_STEAL_DEFAULTS.maxPerGroupPerHour : rawSteal.maxPerGroupPerHour;
  const maxPerDay = rawSteal.maxPerDay === undefined ? STICKERS_STEAL_DEFAULTS.maxPerDay : rawSteal.maxPerDay;
  const maxStaticKb = rawSteal.maxStaticKb === undefined ? STICKERS_STEAL_DEFAULTS.maxStaticKb : rawSteal.maxStaticKb;
  const maxGifKb = rawSteal.maxGifKb === undefined ? STICKERS_STEAL_DEFAULTS.maxGifKb : rawSteal.maxGifKb;
  const stealGroups = typeof rawSteal.groups === 'string' ? rawSteal.groups.trim() : '';
  if (typeof maxCandidates !== 'number' || !Number.isSafeInteger(maxCandidates) || maxCandidates < 20 || maxCandidates > 500
      || typeof autoPromoteMinSeen !== 'number' || !Number.isSafeInteger(autoPromoteMinSeen)
      || (autoPromoteMinSeen !== 0 && (autoPromoteMinSeen < 2 || autoPromoteMinSeen > 20))
      || typeof minSeenToDownload !== 'number' || !Number.isSafeInteger(minSeenToDownload) || minSeenToDownload < 1 || minSeenToDownload > 10
      || typeof maxPerGroupPerHour !== 'number' || !Number.isSafeInteger(maxPerGroupPerHour) || maxPerGroupPerHour < 1 || maxPerGroupPerHour > 60
      || typeof maxPerDay !== 'number' || !Number.isSafeInteger(maxPerDay) || maxPerDay < 5 || maxPerDay > 300
      || typeof maxStaticKb !== 'number' || !Number.isSafeInteger(maxStaticKb) || maxStaticKb < 64 || maxStaticKb > 2048
      || typeof maxGifKb !== 'number' || !Number.isSafeInteger(maxGifKb) || maxGifKb < 64 || maxGifKb > 2048) {
    throw new Error('请检查偷图参数范围');
  }
  if (stealGroups) parseIdList(stealGroups);

  return {
    enabled,
    minTextGap,
    deliveryMode,
    maxPerGroupPerDay,
    autoTag: { provider, apiBaseUrl, model, batchSize },
    steal: {
      enabled: stealEnabled,
      maxCandidates,
      autoPromoteMinSeen,
      minSeenToDownload,
      maxPerGroupPerHour,
      maxPerDay,
      maxStaticKb,
      maxGifKb,
      groups: stealGroups,
    },
  };
}

export function safeStickerConfig(raw?: QQMoteConfigSection['stickers']): StickersConfig {
  try { return resolveStickerConfig(raw); } catch {
    return {
      ...STICKERS_DEFAULTS,
      autoTag: { ...STICKERS_AUTO_TAG_DEFAULTS },
      steal: { ...STICKERS_STEAL_DEFAULTS },
    };
  }
}

export function resolveSceneConfig(raw?: Partial<SceneConfig>): SceneConfig {
  const s: SceneConfig = { ...SCENE_DEFAULTS, ...(raw ?? {}) };
  const intIn = (v: number, min: number, max: number) => Number.isSafeInteger(v) && v >= min && v <= max;
  if (!intIn(s.maxLines, 10, 100) || !intIn(s.maxTokens, 800, 12000) || !intIn(s.maxAgeHours, 1, 24)) {
    throw new Error('请检查现场上下文条数、Token 与时效范围');
  }
  const mode = s.standardMode ?? 'incremental';
  if (mode !== 'incremental' && mode !== 'compact') {
    throw new Error('请检查标准模式推流策略选项');
  }
  if (s.splitBubbles !== undefined && typeof s.splitBubbles !== 'boolean') {
    throw new Error('请检查短句拆条开关');
  }
  return { ...s, standardMode: mode };
}

const VALID_SPLIT_PACES = new Set<SplitPace>(['none', 'fast', 'normal', 'slow']);

export function resolveSplitConfig(raw?: SplitConfig, scene?: Partial<SceneConfig>): ResolvedSplitConfig {
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) {
    throw new Error('请检查分段发送配置');
  }
  const s = raw ?? {};
  if (s.enabled !== undefined && typeof s.enabled !== 'boolean') {
    throw new Error('请检查分段发送开关');
  }
  if (s.allowInSharedAccount !== undefined && typeof s.allowInSharedAccount !== 'boolean') {
    throw new Error('请检查共号分段开关');
  }
  const enabled = s.enabled !== undefined ? s.enabled : scene?.splitBubbles !== false;
  const allowInSharedAccount = s.allowInSharedAccount === true;
  const maxParts = s.maxParts === undefined ? SPLIT_DEFAULTS.maxParts : s.maxParts;
  if (typeof maxParts !== 'number' || !Number.isSafeInteger(maxParts) || maxParts < 2 || maxParts > 6) {
    throw new Error('请检查单次最多拆条数（2–6）');
  }
  const pace = s.pace === undefined ? SPLIT_DEFAULTS.pace : s.pace;
  if (!VALID_SPLIT_PACES.has(pace)) {
    throw new Error('请检查气泡停顿节奏选项');
  }
  const maxTotalSec = s.maxTotalSec === undefined ? SPLIT_DEFAULTS.maxTotalSec : s.maxTotalSec;
  if (typeof maxTotalSec !== 'number' || !Number.isSafeInteger(maxTotalSec) || maxTotalSec < 0 || maxTotalSec > 30) {
    throw new Error('请检查单次最长总停顿（0–30 秒）');
  }
  return { enabled, allowInSharedAccount, maxParts, pace, maxTotalSec };
}

export function safeSplitConfig(raw?: SplitConfig, scene?: Partial<SceneConfig>): ResolvedSplitConfig {
  try { return resolveSplitConfig(raw, scene); } catch {
    return { ...SPLIT_DEFAULTS, enabled: scene?.splitBubbles !== false };
  }
}

function normalizeNoticeMode(raw: unknown): NoticeReplyMode {
  if (raw === undefined || raw === 'off') return 'off';
  if (raw === 'fixed' || raw === 'llm') return raw;
  throw new Error('请检查互动回复模式（off / fixed / llm）');
}

export function resolvePokeConfig(raw?: Partial<PokeConfig>): PokeConfig {
  const p = raw ?? {};
  const mode = normalizeNoticeMode(p.mode);
  const fixedReplies = typeof p.fixedReplies === 'string' ? p.fixedReplies.slice(0, 2000) : POKE_DEFAULTS.fixedReplies;
  const llmPrompt = typeof p.llmPrompt === 'string' ? p.llmPrompt.slice(0, 500) : POKE_DEFAULTS.llmPrompt;
  const includeContext = p.includeContext === true;
  const allowDm = p.allowDm === true;
  const cooldownSec = p.cooldownSec === undefined ? POKE_DEFAULTS.cooldownSec : p.cooldownSec;
  if (typeof cooldownSec !== 'number' || !Number.isSafeInteger(cooldownSec) || cooldownSec < 0 || cooldownSec > 600) {
    throw new Error('请检查拍一拍冷却时间（0–600 秒）');
  }
  return { mode, fixedReplies, llmPrompt, includeContext, allowDm, cooldownSec };
}

export function safePokeConfig(raw?: Partial<PokeConfig>): PokeConfig {
  try { return resolvePokeConfig(raw); } catch { return { ...POKE_DEFAULTS }; }
}

export function resolveWelcomeConfig(raw?: Partial<WelcomeConfig>): WelcomeConfig {
  const w = raw ?? {};
  const mode = normalizeNoticeMode(w.mode);
  const groups = typeof w.groups === 'string' ? w.groups.trim() : '';
  if (groups) parseIdList(groups);
  const fixedReplies = typeof w.fixedReplies === 'string' ? w.fixedReplies.slice(0, 2000) : WELCOME_DEFAULTS.fixedReplies;
  const llmPrompt = typeof w.llmPrompt === 'string' ? w.llmPrompt.slice(0, 500) : WELCOME_DEFAULTS.llmPrompt;
  const includeContext = w.includeContext === true;
  const mentionNewMember = w.mentionNewMember !== false;
  const cooldownSec = w.cooldownSec === undefined ? WELCOME_DEFAULTS.cooldownSec : w.cooldownSec;
  if (typeof cooldownSec !== 'number' || !Number.isSafeInteger(cooldownSec) || cooldownSec < 0 || cooldownSec > 600) {
    throw new Error('请检查迎新冷却时间（0–600 秒）');
  }
  return { mode, groups, fixedReplies, llmPrompt, includeContext, mentionNewMember, cooldownSec };
}

export function safeWelcomeConfig(raw?: Partial<WelcomeConfig>): WelcomeConfig {
  try { return resolveWelcomeConfig(raw); } catch { return { ...WELCOME_DEFAULTS }; }
}

export function resolveDmConfig(raw?: Partial<DmConfig>): DmConfig {
  const dm: DmConfig = { ...DM_DEFAULTS, ...(raw ?? {}) };
  if (typeof dm.enabled !== 'boolean' || typeof dm.backfill !== 'boolean'
      || (typeof dm.allowUsers !== 'string' && !Array.isArray(dm.allowUsers))
      || !Number.isSafeInteger(dm.maxPer10Minutes) || dm.maxPer10Minutes < 1 || dm.maxPer10Minutes > 256) {
    throw new Error('请检查私聊配置与频控范围');
  }
  if (dm.enabled) parseIdList(dm.allowUsers);
  return dm;
}

export function resolveProactiveConfig(raw?: Partial<ProactiveConfig>): ProactiveConfig {
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) {
    throw new Error('请检查主动发消息配置');
  }
  const p = raw ?? {};
  if (p.enabled !== undefined && typeof p.enabled !== 'boolean') {
    throw new Error('请检查主动发消息开关');
  }
  const filterMode: ProactiveFilterMode = p.filterMode === undefined || p.filterMode === 'all'
    ? 'all'
    : p.filterMode === 'custom'
      ? 'custom'
      : (() => { throw new Error('请检查主动发消息范围模式'); })();
  if (p.allowUnlisted !== undefined && typeof p.allowUnlisted !== 'boolean') {
    throw new Error('请检查允许未加白名单号码开关');
  }
  const rawGroups = p.allowGroups === undefined ? '' : p.allowGroups;
  const rawUsers = p.allowUsers === undefined ? '' : p.allowUsers;
  if ((typeof rawGroups !== 'string' && !Array.isArray(rawGroups))
      || (typeof rawUsers !== 'string' && !Array.isArray(rawUsers))) {
    throw new Error('请检查主动发消息白名单格式');
  }
  const groupIds = parseIdList(rawGroups);
  const userIds = parseIdList(rawUsers);
  return {
    enabled: p.enabled !== false,
    filterMode,
    allowGroups: groupIds.join(', '),
    allowUsers: userIds.join(', '),
    allowUnlisted: p.allowUnlisted === true,
  };
}

export function safeProactiveConfig(raw?: Partial<ProactiveConfig>): ProactiveConfig {
  try { return resolveProactiveConfig(raw); } catch { return { ...PROACTIVE_DEFAULTS }; }
}

export function resolveAmbientConfig(raw?: Partial<AmbientConfig>): AmbientConfig {
  const a: AmbientConfig = { ...AMBIENT_DEFAULTS, ...(raw ?? {}) };
  const intIn = (v: number, min: number, max: number) => Number.isSafeInteger(v) && v >= min && v <= max;
  if (typeof a.enabled !== 'boolean' || typeof a.groups !== 'string' || typeof a.keywords !== 'string'
      || typeof a.hours !== 'string'
      || !intIn(a.cooldownMin, 5, 720) || !intIn(a.maxPerDay, 1, 50)
      || !intIn(a.minSpeakers, 2, 10) || !intIn(a.minMessages, 3, 30)
      || !intIn(a.fallbackChance, 0, 100) || !intIn(a.ownerQuietSec, 0, 3600)
      || !intIn(a.settleMs, 0, 10000) || !intIn(a.silentCooldownMin, 1, 120)) {
    throw new Error('请检查主动旁听配置参数范围');
  }
  if (a.groups.trim()) parseIdList(a.groups);
  if (parseActiveHours(a.hours) === undefined) {
    throw new Error('活跃时段请使用有效的 HH:MM-HH:MM，24:00 仅可作为结束时间');
  }
  return a;
}

export function resolveArchiveConfig(raw?: Partial<ArchiveConfig>): ArchiveConfig {
  const a: ArchiveConfig = { ...ARCHIVE_DEFAULTS, ...(raw ?? {}) };
  if (typeof a.enabled !== 'boolean' || !Number.isSafeInteger(a.retentionDays) || a.retentionDays < 1 || a.retentionDays > 14) {
    throw new Error('请检查本地流水账配置范围（保留天数 1–14）');
  }
  return a;
}

export function resolveDigestConfig(raw?: Partial<DigestConfig>): DigestConfig {
  const d: DigestConfig = { ...DIGEST_DEFAULTS, ...(raw ?? {}) };
  const intIn = (v: number, min: number, max: number) => Number.isSafeInteger(v) && v >= min && v <= max;
  if (typeof d.enabled !== 'boolean' || typeof d.groups !== 'string'
      || !intIn(d.batchMessages, 30, 300) || !intIn(d.intervalMin, 30, 720)
      || !intIn(d.maxPerDay, 1, 24) || !intIn(d.maxGlobalPerDay, 1, 100)) {
    throw new Error('请检查后台消化参数范围');
  }
  if (d.groups.trim()) parseIdList(d.groups);
  return d;
}

/** 将本机常见简写（localhost:3001 / 127.0.0.1:3001 / http://127.0.0.1:3001）规范化为 ws://127.0.0.1:端口。 */
export function normalizeLoopbackWsUrl(raw: string): string {
  let value = raw.trim();
  if (!value) return '';
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) && /^(?:localhost|127\.0\.0\.1):\d{1,5}(?:\/.*)?$/i.test(value)) {
    value = `ws://${value}`;
  } else if (/^http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}(?:\/.*)?$/i.test(value)) {
    value = `ws://${value.slice('http://'.length)}`;
  }
  value = value.replace(/^ws:\/\/localhost:(\d{1,5})(?=\/|$)/i, 'ws://127.0.0.1:$1');
  if (/^ws:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(value)) value = value.slice(0, -1);
  return value;
}

export function accountEndpoint(cfg: QQMoteConfigSection) {
  if (typeof cfg.wsUrl !== 'string' || !/^ws:\/\/127\.0\.0\.1:\d{1,5}(?:\/onebot\/v11\/ws)?\/?$/.test(cfg.wsUrl)
      || !URL.canParse(cfg.wsUrl) || new URL(cfg.wsUrl).port === '0') {
    throw new Error('仅支持 ws://127.0.0.1:端口，可带 /onebot/v11/ws');
  }
  const self = cfg.expectedSelfId;
  if (typeof self !== 'string' || (self && (!/^[1-9]\d*$/.test(self) || !Number.isSafeInteger(Number(self))))) {
    throw new Error('请检查要核对的登录 QQ 号');
  }
  return { url: cfg.wsUrl, self };
}

export function groupList(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 512 || new Set(input).size !== input.length
      || input.some(id => typeof id !== 'string' || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
    throw new Error('请检查群号，不能重复或超过 512 个');
  }
  return [...input];
}

export function resolveLimitsConfig(raw?: Partial<Limits>): Limits {
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) {
    throw new Error('请检查补史开关、群聊限额和冷却时间');
  }
  const merged: Limits = { ...QQMOTE_DEFAULTS.limits, ...(raw ?? {}) };
  if (typeof merged.muteOnConflict !== 'boolean'
      || typeof merged.pauseAfterError !== 'boolean'
      || !Number.isSafeInteger(merged.backoffBaseSec)
      || !Number.isSafeInteger(merged.backoffMaxSec)
      || merged.backoffMaxSec < merged.backoffBaseSec
      || keys.some(key => !Number.isSafeInteger(merged[key])
        || merged[key] < ranges[key][1] || merged[key] > ranges[key][2])) {
    throw new Error('请检查补史开关、群聊限额和冷却时间');
  }
  return merged;
}

export function safeLimitsConfig(raw?: Partial<Limits>): Limits {
  try { return resolveLimitsConfig(raw); } catch { return { ...DEFAULT_LIMITS }; }
}

const EMPTY_GROUP_LIMITS: Readonly<Record<string, GroupLimitOverride>> = {};
let cachedGroupLimitsKey: string | undefined;
let cachedGroupLimitsMap: Readonly<Record<string, GroupLimitOverride>> = EMPTY_GROUP_LIMITS;

export function safeGroupLimits(raw?: unknown): Readonly<Record<string, GroupLimitOverride>> {
  if (raw === undefined || raw === null || raw === '') return EMPTY_GROUP_LIMITS;
  if (typeof raw === 'string') {
    if (!raw.trim()) return EMPTY_GROUP_LIMITS;
    if (raw === cachedGroupLimitsKey) return cachedGroupLimitsMap;
    try {
      const map = resolveGroupLimits(raw);
      cachedGroupLimitsKey = raw;
      cachedGroupLimitsMap = map;
      return map;
    } catch {
      return EMPTY_GROUP_LIMITS;
    }
  }
  try { return resolveGroupLimits(raw); } catch { return EMPTY_GROUP_LIMITS; }
}

export function effectiveGroupLimits(cfg: QQMoteConfigSection, groupId: string): Limits {
  return resolveEffectiveGroupLimits(safeLimitsConfig(cfg.limits), safeGroupLimits(cfg.groupLimits)[groupId]);
}

export function effectiveDmLimits(cfg: QQMoteConfigSection, maxPer10Minutes: number): Limits {
  return { ...safeLimitsConfig(cfg.limits), maxGroupPer10Minutes: maxPer10Minutes };
}

export function connection(cfg: QQMoteConfigSection) {
  const group = typeof cfg.groupIds === 'string' ? cfg.groupIds.trim() : '';
  const scene = resolveSceneConfig(cfg.scene);
  if (cfg.split !== undefined) resolveSplitConfig(cfg.split, scene);
  const dm = resolveDmConfig(cfg.dm);
  const proactive = resolveProactiveConfig(cfg.proactive);
  const ambient = resolveAmbientConfig(cfg.ambient);
  const archive = resolveArchiveConfig(cfg.archive);
  const digest = resolveDigestConfig(cfg.digest);
  if (group && (!/^[1-9]\d*$/.test(group) || !Number.isSafeInteger(Number(group)))) {
    throw new Error('请先在群管理中选择监听群');
  }
  const { url, self } = accountEndpoint(cfg);
  const groups = groupList(cfg.listenGroups === undefined ? (group ? [group] : []) : cfg.listenGroups);
  if (typeof cfg.sharedAccount?.enabled !== 'boolean' || typeof cfg.sharedAccount.label !== 'string'
    || (cfg.sharedAccount.wakeOnOwner !== undefined && typeof cfg.sharedAccount.wakeOnOwner !== 'boolean')
    || typeof cfg.media?.enabled !== 'boolean') throw new Error('请检查共号与附件配置');
  if (typeof cfg.stickers?.enabled !== 'boolean') throw new Error('请检查本地表情开关');
  resolveStickerConfig(cfg.stickers);
  resolveIgnoreUsers(cfg.ignoreUsers);
  resolveSharedBotPeers(cfg.sharedBotPeers);
  resolveSignatureConfig(cfg.signature);
  resolvePokeConfig(cfg.poke);
  resolveWelcomeConfig(cfg.welcome);
  if (typeof cfg.backfill !== 'boolean') {
    throw new Error('请检查补史开关、群聊限额和冷却时间');
  }
  const limits = resolveLimitsConfig(cfg.limits);
  cfg.limits = limits;
  const groupLimits = resolveGroupLimits(cfg.groupLimits);
  cfg.groupLimits = serializeGroupLimits(groupLimits);
  return { group, groups, url, self, scene, dm, proactive, ambient, archive, digest, dmUsers: dm.enabled ? parseIdList(dm.allowUsers) : [] };
}

export function qqmoteConfigGroup(t: typeof zh, managed = false): ConfigGroup {
  return {
    id: 'world:qqmote', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.label,
      properties: {
        'worlds.qqmote.wsUrl': { type: 'string', title: t.connection, description: t.connectionHint, 'x-hot': false },
        'worlds.qqmote.expectedSelfId': { type: 'string', title: t.account, description: t.accountHint, 'x-hot': false },
        'worlds.qqmote.chatMode':{ type:'string',title:t.chatMode,description:t.chatModeHint,enum:['auto','standard','isolated','legacy'],'x-hot':false },
        'worlds.qqmote.accessCode':{type:'string',title:t.accessCode,description:t.codeHint,'x-hot':false},
        'worlds.qqmote.dedicatedLogin':{type:'boolean',title:t.dedicated,description:t.dedicatedHint,'x-hot':false},
        ...(!managed ? { 'worlds.qqmote.groupIds': { type: 'string' as const, title: t.group, description: t.groupHint, 'x-hot': false } } : {}),
        'worlds.qqmote.sharedAccount.enabled': { type: 'boolean', title: t.shared, description: t.sharedHint, 'x-hot': false },
        'worlds.qqmote.sharedAccount.label': { type: 'string', title: t.sharedLabel, 'x-hot': false },
        'worlds.qqmote.sharedAccount.wakeOnOwner': { type: 'boolean', title: t.sharedWakeOnOwner, description: t.sharedWakeOnOwnerHint, 'x-hot': true },
        'worlds.qqmote.media.enabled': { type: 'boolean', title: t.media, description: t.mediaHint, 'x-hot': true, 'x-warning': true },
        'worlds.qqmote.wakeWords': { type: 'string', title: t.names, description: t.namesHint, 'x-hot': true },
        'worlds.qqmote.wakeOnReply': { type: 'boolean', title: t.quote, 'x-hot': true },
        'worlds.qqmote.ignoreUsers': { type: 'string', title: t.ignoreUsers, description: t.ignoreUsersHint, 'x-hot': true },
        'worlds.qqmote.sharedBotPeers': { type: 'string', title: t.sharedBotPeers, description: t.sharedBotPeersHint, 'x-hot': true },
        'worlds.qqmote.backfill': { type: 'boolean', title: t.backfill, description: t.backfillHint, 'x-hot': true },
        'worlds.qqmote.stickers.enabled': {
          type: 'boolean', title: t.stickers, description: t.stickersHint, 'x-hot': true, 'x-warning': true,
        },
        'worlds.qqmote.stickers.minTextGap': {
          type: 'integer', title: t.stickersMinTextGap, description: t.stickersMinTextGapHint, minimum: 0, maximum: 5, 'x-hot': true,
        },
        'worlds.qqmote.stickers.deliveryMode': {
          type: 'string', title: t.stickersDeliveryMode, description: t.stickersDeliveryModeHint, enum: ['inline', 'separate'], 'x-hot': true,
        },
        'worlds.qqmote.stickers.maxPerGroupPerDay': {
          type: 'integer', title: t.stickersMaxPerDay, description: t.stickersMaxPerDayHint, minimum: 0, maximum: 200, 'x-hot': true,
        },
        'worlds.qqmote.stickers.autoTag.provider': {
          type: 'string', title: t.stickersAutoTagProvider, description: t.stickersAutoTagProviderHint, enum: ['auto', 'active', 'custom'], 'x-hot': true,
        },
        'worlds.qqmote.stickers.autoTag.apiBaseUrl': {
          type: 'string', title: t.stickersAutoTagUrl, description: t.stickersAutoTagUrlHint, 'x-hot': true,
        },
        'worlds.qqmote.stickers.autoTag.model': {
          type: 'string', title: t.stickersAutoTagModel, description: t.stickersAutoTagModelHint, 'x-hot': true,
        },
        'worlds.qqmote.stickers.autoTag.batchSize': {
          type: 'integer', title: t.stickersAutoTagBatchSize, description: t.stickersAutoTagBatchSizeHint,
          minimum: STICKER_TAG_BATCH.min, maximum: STICKER_TAG_BATCH.max, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.enabled': {
          type: 'boolean', title: t.stickersStealEnabled, description: t.stickersStealEnabledHint, 'x-hot': true, 'x-warning': true,
        },
        'worlds.qqmote.stickers.steal.maxCandidates': {
          type: 'integer', title: t.stickersStealMaxCandidates, minimum: 20, maximum: 500, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.minSeenToDownload': {
          type: 'integer', title: t.stickersStealMinSeen, minimum: 1, maximum: 10, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.maxPerGroupPerHour': {
          type: 'integer', title: t.stickersStealMaxGroupHour, minimum: 1, maximum: 60, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.maxPerDay': {
          type: 'integer', title: t.stickersStealMaxDay, minimum: 5, maximum: 300, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.maxStaticKb': {
          type: 'integer', title: t.stickersStealMaxStaticKb, minimum: 64, maximum: 2048, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.maxGifKb': {
          type: 'integer', title: t.stickersStealMaxGifKb, minimum: 64, maximum: 2048, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.groups': {
          type: 'string', title: t.stickersStealGroups, 'x-hot': true,
        },
        'worlds.qqmote.stickers.steal.autoPromoteMinSeen': {
          type: 'integer', title: t.stickersStealAutoPromote, description: t.stickersStealAutoPromoteHint, minimum: 0, maximum: 20, 'x-hot': true,
        },
        'worlds.qqmote.scene.maxLines': { type: 'integer', title: t.sceneMaxLines, description: t.sceneMaxLinesHint, minimum: 10, maximum: 100, 'x-hot': false },
        'worlds.qqmote.scene.maxTokens': { type: 'integer', title: t.sceneMaxTokens, description: t.sceneMaxTokensHint, minimum: 800, maximum: 12000, 'x-hot': false },
        'worlds.qqmote.scene.maxAgeHours': { type: 'integer', title: t.sceneMaxAgeHours, description: t.sceneMaxAgeHoursHint, minimum: 1, maximum: 24, 'x-hot': false },
        'worlds.qqmote.scene.standardMode': {
          type: 'string', title: t.sceneStandardMode, description: t.sceneStandardModeHint, enum: ['incremental', 'compact'], 'x-hot': true,
        },
      },
    },
  };
}

export function splitConfigGroup(t: typeof zh): ConfigGroup {
  return {
    id: 'world:qqmote:split', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.tuningCardSplit, description: t.splitSectionHint,
      properties: {
        'worlds.qqmote.split.enabled': { type: 'boolean', title: t.splitEnabled, description: t.splitEnabledHint, 'x-hot': true },
        'worlds.qqmote.split.allowInSharedAccount': { type: 'boolean', title: t.splitAllowShared, description: t.splitAllowSharedHint, 'x-hot': true },
        'worlds.qqmote.split.maxParts': { type: 'integer', title: t.splitMaxParts, description: t.splitMaxPartsHint, minimum: 2, maximum: 6, 'x-hot': true },
        'worlds.qqmote.split.pace': { type: 'string', title: t.splitPace, description: t.splitPaceHint, enum: ['none', 'fast', 'normal', 'slow'], 'x-hot': true },
        'worlds.qqmote.split.maxTotalSec': { type: 'integer', title: t.splitMaxTotalSec, description: t.splitMaxTotalSecHint, minimum: 0, maximum: 30, 'x-hot': true },
      },
    },
  };
}

export function limitsConfigGroup(t: typeof zh): ConfigGroup {
  const properties: Record<string, ConfigProperty> = {};
  for (const key of keys) {
    const [, minimum, maximum] = ranges[key];
    properties[`worlds.qqmote.limits.${key}`] = { type: 'integer', title: t[key], minimum, maximum, 'x-hot': true };
  }
  for (const key of ['muteOnConflict', 'pauseAfterError'] as const) {
    properties[`worlds.qqmote.limits.${key}`] = { type: 'boolean', title: t[key], 'x-hot': true };
  }
  properties['worlds.qqmote.groupLimits'] = {
    type: 'string', title: t.groupLimitsTitle, description: t.groupLimitsHint, 'x-hot': true,
  };
  return {
    id: 'world:qqmote:limits', owner: 'world:qqmote',
    schema: { type: 'object', title: t.limits, description: t.limitsHint, properties },
  };
}

export function dmConfigGroup(t: typeof zh): ConfigGroup {
  return {
    id: 'world:qqmote:dm', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.dmTitle, description: t.dmHint,
      properties: {
        'worlds.qqmote.dm.enabled': { type: 'boolean', title: t.dmEnabled, description: t.dmEnabledHint, 'x-hot': false },
        'worlds.qqmote.dm.allowUsers': { type: 'string', title: t.dmAllowUsers, description: t.dmAllowUsersHint, 'x-hot': false },
        'worlds.qqmote.dm.maxPer10Minutes': { type: 'integer', title: t.dmMaxPer10Minutes, minimum: 1, maximum: 256, 'x-hot': false },
      },
    },
  };
}

export function proactiveConfigGroup(t: typeof zh): ConfigGroup {
  return {
    id: 'world:qqmote:proactive', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.proactiveTitle, description: t.proactiveSectionHint,
      properties: {
        'worlds.qqmote.proactive.enabled': { type: 'boolean', title: t.proactiveEnabled, description: t.proactiveEnabledHint, 'x-hot': true },
        'worlds.qqmote.proactive.filterMode': { type: 'string', title: t.proactiveFilterMode, enum: ['all', 'custom'], 'x-hot': true },
        'worlds.qqmote.proactive.allowGroups': { type: 'string', title: t.proactiveAllowGroups, description: t.proactiveAllowGroupsHint, 'x-hot': true },
        'worlds.qqmote.proactive.allowUsers': { type: 'string', title: t.proactiveAllowUsers, description: t.proactiveAllowUsersHint, 'x-hot': true },
        'worlds.qqmote.proactive.allowUnlisted': { type: 'boolean', title: t.proactiveAllowUnlisted, description: t.proactiveAllowUnlistedHint, 'x-hot': true, 'x-warning': true },
      },
    },
  };
}

export function ambientConfigGroup(t: typeof zh): ConfigGroup {
  return {
    id: 'world:qqmote:ambient', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.ambientTitle, description: t.ambientHint,
      properties: {
        'worlds.qqmote.ambient.enabled': { type: 'boolean', title: t.ambientEnabled, description: t.ambientEnabledHint, 'x-hot': true },
        'worlds.qqmote.ambient.groups': { type: 'string', title: t.ambientGroups, description: t.ambientGroupsHint, 'x-hot': true },
        'worlds.qqmote.ambient.keywords': { type: 'string', title: t.ambientKeywords, description: t.ambientKeywordsHint, 'x-hot': true },
        'worlds.qqmote.ambient.hours': { type: 'string', title: t.ambientHours, description: t.ambientHoursHint, 'x-hot': true },
        'worlds.qqmote.ambient.cooldownMin': { type: 'integer', title: t.ambientCooldownMin, minimum: 5, maximum: 720, 'x-hot': true },
        'worlds.qqmote.ambient.maxPerDay': { type: 'integer', title: t.ambientMaxPerDay, minimum: 1, maximum: 50, 'x-hot': true },
        'worlds.qqmote.ambient.minSpeakers': { type: 'integer', title: t.ambientMinSpeakers, minimum: 2, maximum: 10, 'x-hot': true },
        'worlds.qqmote.ambient.minMessages': { type: 'integer', title: t.ambientMinMessages, minimum: 3, maximum: 30, 'x-hot': true },
        'worlds.qqmote.ambient.fallbackChance': { type: 'integer', title: t.ambientFallbackChance, minimum: 0, maximum: 100, 'x-hot': true },
        'worlds.qqmote.ambient.ownerQuietSec': { type: 'integer', title: t.ambientOwnerQuietSec, minimum: 0, maximum: 3600, 'x-hot': true },
        'worlds.qqmote.ambient.silentCooldownMin': { type: 'integer', title: t.ambientSilentCooldownMin, minimum: 1, maximum: 120, 'x-hot': true },
      },
    },
  };
}

export function archiveConfigGroup(t: typeof zh): ConfigGroup {
  return {
    id: 'world:qqmote:archive', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.archiveTitle, description: t.archiveSectionHint,
      properties: {
        'worlds.qqmote.archive.enabled': { type: 'boolean', title: t.archiveEnabled, description: t.archiveEnabledHint, 'x-hot': true, 'x-warning': true },
        'worlds.qqmote.archive.retentionDays': { type: 'integer', title: t.archiveRetentionDays, minimum: 1, maximum: 14, 'x-hot': true },
        'worlds.qqmote.digest.enabled': { type: 'boolean', title: t.digestEnabled, description: t.digestEnabledHint, 'x-hot': true, 'x-warning': true },
        'worlds.qqmote.digest.groups': { type: 'string', title: t.digestGroups, description: t.digestGroupsHint, 'x-hot': true },
        'worlds.qqmote.digest.batchMessages': { type: 'integer', title: t.digestBatchMessages, minimum: 30, maximum: 300, 'x-hot': true },
        'worlds.qqmote.digest.intervalMin': { type: 'integer', title: t.digestIntervalMin, minimum: 30, maximum: 720, 'x-hot': true },
        'worlds.qqmote.digest.maxPerDay': { type: 'integer', title: t.digestMaxPerDay, minimum: 1, maximum: 24, 'x-hot': true },
        'worlds.qqmote.digest.maxGlobalPerDay': { type: 'integer', title: t.digestMaxGlobalPerDay, minimum: 1, maximum: 100, 'x-hot': true },
      },
    },
  };
}

export function signatureConfigGroup(t: typeof zh): ConfigGroup {
  return {
    id: 'world:qqmote:signature', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.signatureTitle, description: t.signatureSectionHint,
      properties: {
        'worlds.qqmote.signature.enabled': { type: 'boolean', title: t.signatureEnabled, description: t.signatureEnabledHint, 'x-hot': true },
        'worlds.qqmote.signature.position': { type: 'string', title: t.signaturePosition, enum: ['prefix', 'suffix'], 'x-hot': true },
        'worlds.qqmote.signature.mode': { type: 'string', title: t.signatureMode, enum: ['static', 'random', 'template'], 'x-hot': true },
        'worlds.qqmote.signature.text': { type: 'string', title: t.signatureText, description: t.signatureTextHint, 'x-hot': true },
        'worlds.qqmote.signature.separator': { type: 'string', title: t.signatureSeparator, enum: ['none', 'space', 'newline'], 'x-hot': true },
        'worlds.qqmote.signature.applyToDm': { type: 'boolean', title: t.signatureApplyToDm, 'x-hot': true },
        'worlds.qqmote.signature.remoteUrl': { type: 'string', title: t.signatureRemoteUrl, description: t.signatureRemoteUrlHint, 'x-hot': true, 'x-warning': true },
      },
    },
  };
}

export function noticesConfigGroup(t: typeof zh): ConfigGroup {
  return {
    id: 'world:qqmote:notices', owner: 'world:qqmote',
    schema: {
      type: 'object', title: t.noticesTitle, description: t.noticesSectionHint,
      properties: {
        'worlds.qqmote.poke.mode': { type: 'string', title: t.pokeMode, enum: ['off', 'fixed', 'llm'], 'x-hot': true },
        'worlds.qqmote.poke.fixedReplies': { type: 'string', title: t.pokeFixedReplies, description: t.pokeFixedRepliesHint, 'x-hot': true },
        'worlds.qqmote.poke.llmPrompt': { type: 'string', title: t.pokeLlmPrompt, description: t.pokeLlmPromptHint, 'x-hot': true },
        'worlds.qqmote.poke.includeContext': { type: 'boolean', title: t.pokeIncludeContext, 'x-hot': true },
        'worlds.qqmote.poke.allowDm': { type: 'boolean', title: t.pokeAllowDm, 'x-hot': true },
        'worlds.qqmote.poke.cooldownSec': { type: 'integer', title: t.pokeCooldownSec, minimum: 0, maximum: 600, 'x-hot': true },
        'worlds.qqmote.welcome.mode': { type: 'string', title: t.welcomeMode, enum: ['off', 'fixed', 'llm'], 'x-hot': true },
        'worlds.qqmote.welcome.groups': { type: 'string', title: t.welcomeGroups, description: t.welcomeGroupsHint, 'x-hot': true },
        'worlds.qqmote.welcome.fixedReplies': { type: 'string', title: t.welcomeFixedReplies, description: t.welcomeFixedRepliesHint, 'x-hot': true },
        'worlds.qqmote.welcome.llmPrompt': { type: 'string', title: t.welcomeLlmPrompt, description: t.welcomeLlmPromptHint, 'x-hot': true },
        'worlds.qqmote.welcome.includeContext': { type: 'boolean', title: t.welcomeIncludeContext, 'x-hot': true },
        'worlds.qqmote.welcome.mentionNewMember': { type: 'boolean', title: t.welcomeMentionNewMember, 'x-hot': true },
        'worlds.qqmote.welcome.cooldownSec': { type: 'integer', title: t.welcomeCooldownSec, minimum: 0, maximum: 600, 'x-hot': true },
      },
    },
  };
}
