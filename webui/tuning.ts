import type { WebUiPanelContext, WebUiSheet } from 'cortico/web/shared/client-panel.ts';
import type { ConfigValue } from 'cortico/core/config-schema.ts';
import type zh from '../src/locales/zh.json';
import { parseActiveHours } from '../src/active-hours.ts';
import {
  applyLimitPresetToLimits, DEFAULT_LIMITS, detectLimitPreset, formatQuotaStatusLines,
  GROUP_OVERRIDE_NUM_KEYS, LIMIT_KEYS, LIMIT_RANGES, resolveEffectiveGroupLimits, serializeGroupLimits,
  type ConcreteLimitPresetId, type GroupLimitOverride, type LimitKey, type LimitPresetId, type Limits,
  type QuotaSnapshotLike,
} from '../src/limit-presets.ts';
import { svgIcon, type IconId } from './icons.ts';
import {
  confirmChange, createChipEditor, createGroupFilter, fillTemplate, integerFields, isAllowedRemoteUrl, isValidQqId,
  qqmBtn, replaceChoices, revealInput, splitIdInput, splitTokenInput, groupCheck, tintChannel, type FriendItem,
} from './shared.ts';

interface SharedBotPeerRule {
  userId: string;
  botName?: string;
  markers: string[];
  matchActionPrefix?: boolean;
}

interface SignatureDraft {
  enabled: boolean;
  position: 'prefix' | 'suffix';
  mode: 'static' | 'random' | 'template';
  text: string;
  separator: 'none' | 'space' | 'newline';
  applyToDm: boolean;
  remoteUrl: string;
}

interface NoticeModeDraft {
  mode: 'off' | 'fixed' | 'llm';
}

type SplitPaceDraft = 'none' | 'fast' | 'normal' | 'slow';

interface SplitDraft {
  enabled: boolean;
  allowInSharedAccount: boolean;
  maxParts: number;
  pace: SplitPaceDraft;
  maxTotalSec: number;
}

interface ProactiveDraft {
  enabled: boolean;
  filterMode: 'all' | 'custom';
  allowGroups: string;
  allowUsers: string;
  allowUnlisted: boolean;
}

interface PokeDraft extends NoticeModeDraft {
  fixedReplies: string;
  llmPrompt: string;
  includeContext: boolean;
  allowDm: boolean;
  cooldownSec: number;
}

interface WelcomeDraft extends NoticeModeDraft {
  groups: string;
  fixedReplies: string;
  llmPrompt: string;
  includeContext: boolean;
  mentionNewMember: boolean;
  cooldownSec: number;
}

interface TuningConfig {
  wakeWords: string;
  wakeOnReply: boolean;
  ignoreUsers: string;
  sharedBotPeers: SharedBotPeerRule[];
  backfill: boolean;
  sharedAccount: { enabled: boolean; label: string; wakeOnOwner: boolean };
  media: { enabled: boolean };
  limits: Limits;
  groupLimits: Record<string, GroupLimitOverride>;
  scene: { maxLines: number; maxTokens: number; maxAgeHours: number; standardMode?: 'incremental' | 'compact'; splitBubbles?: boolean };
  split: SplitDraft;
  proactive: ProactiveDraft;
  ambient: {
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
    silentCooldownMin: number;
  };
  archive: {
    enabled: boolean;
    retentionDays: number;
  };
  digest: {
    enabled: boolean;
    groups: string;
    batchMessages: number;
    intervalMin: number;
    maxPerDay: number;
    maxGlobalPerDay: number;
  };
  signature: SignatureDraft;
  poke: PokeDraft;
  welcome: WelcomeDraft;
}

interface GroupArchiveStat {
  scope: string;
  groupId: string;
  messages: number;
  undigested: number;
  digests: number;
  lastDigestAt: number;
  digestToday: number;
}

interface ArchiveStats {
  totalMessages: number;
  totalDigests: number;
  groups: Record<string, GroupArchiveStat>;
}

interface ChannelLimitWindow {
  kind: 'group' | 'dm';
  id: string;
  name: string;
  listening: boolean;
  preset: LimitPresetId;
  overridden: boolean;
  window: QuotaSnapshotLike;
}

interface LimitWindowsSnapshot {
  fetchedAtMs: number;
  channels: ChannelLimitWindow[];
}

interface TuningSnapshot {
  t: typeof zh;
  timezone?: string;
  enabled: boolean;
  online: boolean;
  mode?: 'single-core' | 'standard' | 'offline';
  digestSupported: boolean;
  digestBlocker?:string;
  ambientSupported?:boolean;
  digestingGroup?: string;
  archiveStats: ArchiveStats;
  limitWindows?: LimitWindowsSnapshot;
  proactiveWhitelist?: {
    dmListening: boolean;
    groups: { id: string; name: string; listening: boolean }[];
    friends: FriendItem[];
  };
  cfg: TuningConfig;
  groups: { id: string; name: string; listening: boolean }[];
}

function cloneLimits(raw?: Partial<Limits>): Limits {
  return { ...DEFAULT_LIMITS, ...(raw ?? {}) };
}

function cloneGroupLimits(raw?: Record<string, GroupLimitOverride>): Record<string, GroupLimitOverride> {
  const out: Record<string, GroupLimitOverride> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [gid, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.preset !== 'custom') {
      out[gid] = { preset: entry.preset };
      continue;
    }
    const copy: GroupLimitOverride = { preset: 'custom' };
    for (const k of GROUP_OVERRIDE_NUM_KEYS) {
      if (typeof entry[k] === 'number' && Number.isSafeInteger(entry[k])) copy[k] = entry[k];
    }
    out[gid] = copy;
  }
  return out;
}

function cloneCfg(cfg: TuningConfig): TuningConfig {
  return {
    wakeWords: cfg.wakeWords,
    wakeOnReply: cfg.wakeOnReply,
    ignoreUsers: cfg.ignoreUsers,
    sharedBotPeers: (cfg.sharedBotPeers ?? []).map(r => ({
      userId: r.userId,
      ...(r.botName ? { botName: r.botName } : {}),
      markers: [...r.markers],
      ...(r.matchActionPrefix ? { matchActionPrefix: true } : {}),
    })),
    backfill: cfg.backfill,
    sharedAccount: {
      enabled: cfg.sharedAccount.enabled,
      label: cfg.sharedAccount.label,
      wakeOnOwner: cfg.sharedAccount.wakeOnOwner === true,
    },
    media: { ...cfg.media },
    limits: cloneLimits(cfg.limits),
    groupLimits: cloneGroupLimits(cfg.groupLimits),
    scene: {
      ...cfg.scene,
      standardMode: cfg.scene?.standardMode === 'compact' ? 'compact' : 'incremental',
    },
    split: {
      enabled: cfg.split?.enabled !== undefined ? cfg.split.enabled : cfg.scene?.splitBubbles !== false,
      allowInSharedAccount: cfg.split?.allowInSharedAccount === true,
      maxParts: cfg.split?.maxParts ?? 3,
      pace: cfg.split?.pace === 'none' || cfg.split?.pace === 'fast' || cfg.split?.pace === 'slow' ? cfg.split.pace : 'normal',
      maxTotalSec: cfg.split?.maxTotalSec ?? 8,
    },
    proactive: {
      enabled: cfg.proactive?.enabled !== false,
      filterMode: cfg.proactive?.filterMode === 'custom' ? 'custom' : 'all',
      allowGroups: cfg.proactive?.allowGroups ?? '',
      allowUsers: cfg.proactive?.allowUsers ?? '',
      allowUnlisted: cfg.proactive?.allowUnlisted === true,
    },
    ambient: { ...cfg.ambient },
    archive: { ...cfg.archive },
    digest: { ...cfg.digest, maxGlobalPerDay: cfg.digest?.maxGlobalPerDay ?? 24 },
    signature: {
      enabled: cfg.signature?.enabled === true,
      position: cfg.signature?.position === 'prefix' ? 'prefix' : 'suffix',
      mode: cfg.signature?.mode === 'random' || cfg.signature?.mode === 'template' ? cfg.signature.mode : 'static',
      text: cfg.signature?.text ?? '',
      separator: cfg.signature?.separator === 'space' || cfg.signature?.separator === 'newline' ? cfg.signature.separator : 'none',
      applyToDm: cfg.signature?.applyToDm === true,
      remoteUrl: cfg.signature?.remoteUrl ?? '',
    },
    poke: {
      mode: cfg.poke?.mode === 'fixed' || cfg.poke?.mode === 'llm' ? cfg.poke.mode : 'off',
      fixedReplies: cfg.poke?.fixedReplies ?? '',
      llmPrompt: cfg.poke?.llmPrompt ?? '',
      includeContext: cfg.poke?.includeContext === true,
      allowDm: cfg.poke?.allowDm === true,
      cooldownSec: cfg.poke?.cooldownSec ?? 20,
    },
    welcome: {
      mode: cfg.welcome?.mode === 'fixed' || cfg.welcome?.mode === 'llm' ? cfg.welcome.mode : 'off',
      groups: cfg.welcome?.groups ?? '',
      fixedReplies: cfg.welcome?.fixedReplies ?? '',
      llmPrompt: cfg.welcome?.llmPrompt ?? '',
      includeContext: cfg.welcome?.includeContext === true,
      mentionNewMember: cfg.welcome?.mentionNewMember !== false,
      cooldownSec: cfg.welcome?.cooldownSec ?? 15,
    },
  };
}

function serializePeers(list: readonly SharedBotPeerRule[]): string {
  return list.length ? JSON.stringify(list) : '';
}

function previewSignatureText(sig: SignatureDraft, sampleBody: string, remoteTag: string, timeZone?:string): string {
  const sep = sig.separator === 'space' ? ' ' : sig.separator === 'newline' ? '\n' : '';
  const now = new Date();
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: timeZone || undefined, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  }
  const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]));
  const hhmm = `${parts.hour}:${parts.minute}`;
  const mmdd = `${parts.month}-${parts.day}`;
  const ymd = `${parts.year}-${mmdd}`;
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const wd = weekdays[new Date(`${ymd}T00:00:00Z`).getUTCDay()] ?? '周一';
  const hasRemote = !!sig.remoteUrl.trim();
  let rendered = '';
  if (sig.mode === 'static') {
    rendered = sig.text.trim() || (hasRemote ? remoteTag : '');
  } else if (sig.mode === 'random') {
    const first = sig.text.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    rendered = first ?? (hasRemote ? remoteTag : '');
  } else {
    const tpl = sig.text.trim() || (hasRemote ? '{remote}' : '');
    rendered = tpl
      .replace(/\{\{?time\}?\}/gi, hhmm)
      .replace(/\{\{?date\}?\}/gi, mmdd)
      .replace(/\{\{?ymd\}?\}/gi, ymd)
      .replace(/\{\{?weekday\}?\}/gi, wd)
      .replace(/\{\{?remote\}?\}/gi, hasRemote ? remoteTag : '')
      .replace(/\{\{?pick:([^{}]{1,200})\}?\}/gi, (_f, body: string) => body.split('|').map(s => s.trim()).find(Boolean) ?? '');
  }
  const clean = rendered.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 48);
  if (!clean) return sampleBody;
  return sig.position === 'prefix' ? `${clean}${sep}${sampleBody}` : `${sampleBody}${sep}${clean}`;
}

function normList(raw: string, bySpace = false): string {
  return (bySpace ? splitIdInput(raw) : splitTokenInput(raw)).join(', ');
}

// 配置路径由 computeDiff 生成。只把未提交的字段带到新快照，保留列表等字段的编辑格式。
function overlayEdits<T extends object>(saved: T, edited: T, paths: Set<string>, prefix = 'worlds.qqmote') {
  for (const key in saved) {
    const path = `${prefix}.${key}`;
    const a = saved[key], b = edited[key];
    if (paths.has(path)) saved[key] = b;
    else if (path !== 'worlds.qqmote.groupLimits' && a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) {
      overlayEdits(a, b, paths, path);
    }
  }
}

export async function mountTuning(ctx: WebUiPanelContext) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let snap = await ctx.invoke<TuningSnapshot>('load', []);
  if (signal.aborted) return;
  const { t } = snap;

  let baseline = cloneCfg(snap.cfg);
  let draft = cloneCfg(snap.cfg);
  let saving = false;
  const pendingRestart = new Set<string>();
  const coldFields = [
    { key: 'scene.maxLines', label: t.sceneMaxLines, read: (cfg: TuningConfig) => cfg.scene.maxLines },
    { key: 'scene.maxTokens', label: t.sceneMaxTokens, read: (cfg: TuningConfig) => cfg.scene.maxTokens },
    { key: 'scene.maxAgeHours', label: t.sceneMaxAgeHours, read: (cfg: TuningConfig) => cfg.scene.maxAgeHours },
    { key: 'sharedAccount.enabled', label: t.shared, read: (cfg: TuningConfig) => cfg.sharedAccount.enabled },
    { key: 'sharedAccount.label', label: t.sharedLabel, read: (cfg: TuningConfig) => cfg.sharedAccount.label.trim() || '号主' },
  ];
  let readbackFailed = false;
  let saveReport = '';
  const groups = [
    { key: 'qqmote', id: 'world:qqmote', label: t.tuningBaseGroup },
    { key: 'proactive', id: 'world:qqmote:proactive', label: t.tuningCardProactive },
    { key: 'limits', id: 'world:qqmote:limits', label: t.tuningCardLimits },
    { key: 'split', id: 'world:qqmote:split', label: t.tuningCardSplit },
    { key: 'ambient', id: 'world:qqmote:ambient', label: t.tuningCardAmbient },
    { key: 'archive', id: 'world:qqmote:archive', label: t.tuningCardArchive },
    { key: 'signature', id: 'world:qqmote:signature', label: t.tuningCardSignature },
    { key: 'notices', id: 'world:qqmote:notices', label: t.tuningCardNotices },
  ] as const;
  const foldSheets: WebUiSheet[] = [];

  const root = ui.h('div', 'un-qqm-root');

  function makeFold(id: string, title: string, icon: IconId, tagText: string, tagTone: 'on' | 'plain', defaultOpen: boolean) {
    const sheet = ui.foldSheet(id, { title, defaultOpen });
    const h3 = sheet.el.querySelector('summary > h3');
    if (h3) {
      h3.prepend(svgIcon(doc, icon, 15, 'un-qqm-icon'));
      h3.append(ui.pill(tagText, tagTone));
    }
    foldSheets.push(sheet);
    return sheet;
  }

  /** 次级进阶参数折叠区：默认收起，醒目条栏呈现，经 ctx.memo 跨导航持久记忆展开/收起状态。 */
  function memoFold(id: string, title: string) {
    const key = `adv:${id}`;
    const el = doc.createElement('details');
    el.className = 'un-qqm-adv-fold';
    el.open = ctx.memo.get<boolean>(key, false);
    const summary = doc.createElement('summary');
    const tagEl = ui.h('span', 'un-qqm-adv-tag', t.tuningAdvBadge);
    const titleEl = ui.h('span', 'un-qqm-adv-title', title);
    const note = ui.h('span', 'un-qqm-adv-note un-qqm-tabular');
    summary.append(tagEl, titleEl, note);
    const body = ui.h('div', 'un-qqm-adv-body');
    el.append(summary, body);
    el.addEventListener('toggle', () => {
      ctx.memo.set(key, el.open);
    }, { signal });
    return { el, note, body };
  }

  function toggleRow(cb: ReturnType<typeof ui.checkbox>, badge?: HTMLElement): HTMLDivElement {
    const row = ui.h('div', 'un-qqm-toggle-row');
    row.append(cb.el);
    if (badge) row.append(badge);
    return row;
  }

  const numbers = integerFields(ctx, syncUi, t.tuningBadRange);
  const { numInput } = numbers;

  function fieldBox(label: string, control: HTMLElement): HTMLLabelElement {
    const box = ui.h('label', 'un-qqm-field-box');
    box.append(ui.h('span', 'un-qqm-field-label', label), control);
    return box;
  }

  // 1. 顶栏（轻量卡片壳层，避免被宿主首张 .sheet:first-child 清零顶部内边距）
  const headCard = ui.h('section', 'un-qqm-card un-qqm-tuning-head');
  const headTitleRow = ui.h('div', 'un-qqm-tuning-head-top');
  const headTitle = ui.h('h3', 'un-qqm-card-title');
  headTitle.append(svgIcon(doc, 'nori-bloom-gear', 16, 'un-qqm-icon'), ui.h('span', null, t.tuningTitle));
  const foldTools = ui.h('div', 'un-qqm-fold-tools');
  const expandAllBtn = qqmBtn(ctx, t.tuningExpandAll, undefined, {
    size: 'sm',
    onClick: () => { for (const s of foldSheets) (s.el as HTMLDetailsElement).open = true; },
  });
  const collapseAllBtn = qqmBtn(ctx, t.tuningCollapseAll, undefined, {
    size: 'sm',
    onClick: () => { for (const s of foldSheets) (s.el as HTMLDetailsElement).open = false; },
  });
  const reloadBtn = qqmBtn(ctx, t.refreshLog, 'nori-petal-refresh', {
    size: 'sm',
    iconOnly: true,
    onClick: () => { void reloadSnapshot(); },
  });
  foldTools.append(expandAllBtn, collapseAllBtn, reloadBtn);
  headTitleRow.append(headTitle, foldTools);

  const presetRow = ui.h('div', 'un-qqm-preset-row');
  presetRow.append(ui.h('span', 'un-qqm-filter-label', t.tuningPresetsLabel));
  const presetQuiet = qqmBtn(ctx, t.tuningPresetQuiet, 'nori-quiet', {
    size: 'sm',
    title: t.tuningPresetQuietTip,
    onClick: () => void applyPreset('quiet', t.tuningPresetQuiet, t.tuningPresetQuietTip),
  });
  const presetDaily = qqmBtn(ctx, t.tuningPresetDaily, 'nori-smile', {
    size: 'sm',
    title: t.tuningPresetDailyTip,
    onClick: () => void applyPreset('daily', t.tuningPresetDaily, t.tuningPresetDailyTip),
  });
  const presetTest = qqmBtn(ctx, t.tuningPresetTest, 'nori-bell', {
    size: 'sm',
    title: t.tuningPresetTestTip,
    onClick: () => void applyPreset('test', t.tuningPresetTest, t.tuningPresetTestTip),
  });

  presetRow.append(presetQuiet, presetDaily, presetTest);
  const stdCompatBanner = ui.h('p', 'un-qqm-compat-banner', t.tuningStandardBanner);
  headCard.append(headTitleRow, stdCompatBanner, presetRow);
  root.append(headCard);

  // 2. 抽屉 A：唤醒与过滤（首屏：唤醒词 + 引用唤醒；折叠：黑名单 + 共号防互刷）
  const wakeSheet = makeFold('tuning-wake', t.tuningCardWake, 'nori-bell', t.tuningHotTag, 'on', true);

  const wakeWordsBlock = ui.h('div', 'un-qqm-field-block');
  wakeWordsBlock.append(ui.h('div', 'un-qqm-field-label', t.names));
  const wakeWordsEditor = createChipEditor(ctx, {
    onPendingChange: syncUi,
    initial: splitTokenInput(draft.wakeWords),
    placeholder: t.tuningWakeWordsPlaceholder,
    addLabel: t.stickersAddTag,
    removePrefix: t.removeItem,
    onChange: vals => {
      draft.wakeWords = vals.join(', ');
      syncUi();
    },
  });
  wakeWordsBlock.append(wakeWordsEditor.el);

  const wakeOnReplyCb = ui.checkbox(t.quote, {
    checked: draft.wakeOnReply,
    onChange: checked => {
      draft.wakeOnReply = checked;
      syncUi();
    },
  });
  const wakeOnOwnerCb = ui.checkbox(t.sharedWakeOnOwner, {
    checked: draft.sharedAccount.wakeOnOwner,
    onChange: checked => {
      draft.sharedAccount.wakeOnOwner = checked;
      syncUi();
    },
  });
  const wakeOnOwnerNeedPill = ui.pill(t.tuningWakeOnOwnerNeedShared, 'plain');
  const wakeToggleGrid = ui.h('div', 'un-qqm-toggle-grid');
  wakeToggleGrid.append(toggleRow(wakeOnReplyCb), toggleRow(wakeOnOwnerCb, wakeOnOwnerNeedPill));

  const wakeAdv = memoFold('wake', t.tuningAdvWake);
  const ignoreBlock = ui.h('div', 'un-qqm-field-block');
  ignoreBlock.append(ui.h('div', 'un-qqm-field-label', t.ignoreUsers));
  const ignoreEditor = createChipEditor(ctx, {
    onPendingChange: syncUi,
    initial: splitIdInput(draft.ignoreUsers),
    placeholder: t.tuningIgnorePlaceholder,
    addLabel: t.stickersAddTag,
    removePrefix: t.removeItem,
    mono: true,
    splitBySpace: true,
    validate: v => (isValidQqId(v) ? null : t.tuningBadQq),
    onChange: vals => {
      draft.ignoreUsers = vals.join(', ');
      syncUi();
    },
  });
  ignoreBlock.append(ignoreEditor.el, ui.h('p', 'un-qqm-desc', t.tuningIgnoreNote));

  const peerBlock = ui.h('div', 'un-qqm-field-block un-qqm-peer-block');
  peerBlock.append(ui.h('div', 'un-qqm-field-label', t.tuningPeerTitle));
  const peerListEl = ui.h('div', 'un-qqm-peer-list');
  const peerForm = ui.h('div', 'un-qqm-peer-form');
  const peerQqInput = ui.input({ placeholder: t.tuningPeerQqPlaceholder, cls: 'mono' });
  const peerBotInput = ui.input({ placeholder: t.tuningPeerBotNamePlaceholder });
  const peerMarkersInput = ui.input({ placeholder: t.tuningPeerMarkersPlaceholder });
  for (const input of [peerQqInput, peerBotInput, peerMarkersInput]) input.setAttribute('aria-label', input.placeholder);
  const peerActionCb = ui.checkbox(t.tuningPeerActionPrefix, { checked: false });
  const peerInputs=[peerQqInput,peerBotInput,peerMarkersInput];
  const peerPending=()=>peerActionCb.checked||peerInputs.some(n=>!!n.value.trim());
  for(const input of [...peerInputs,peerActionCb.input])input.addEventListener('input',()=>syncUi(),{signal});
  const peerAddBtn = qqmBtn(ctx, t.tuningPeerAdd, 'nori-sprout-plus', {
    size: 'sm',
    onClick: () => {
      const userId = peerQqInput.value.trim();
      if (!isValidQqId(userId)) { ui.toast(t.tuningBadQq, 'bad'); return; }
      if (draft.sharedBotPeers.some(r => r.userId === userId)) { ui.toast(t.tuningPeerDuplicate, 'bad'); return; }
      const botName = peerBotInput.value.trim().replace(/[\]\r\n\t]+/g, '');
      const markers = splitTokenInput(peerMarkersInput.value);
      if(botName.length>16||markers.length>12){ui.toast(t.peerLimits,'bad');return;}
      const matchActionPrefix = peerActionCb.checked;
      if (!markers.length && !matchActionPrefix) { ui.toast(t.tuningPeerNeedMarker, 'bad'); return; }
      draft.sharedBotPeers.push({
        userId,
        ...(botName ? { botName } : {}),
        markers,
        ...(matchActionPrefix ? { matchActionPrefix: true } : {}),
      });
      peerQqInput.value = '';
      peerBotInput.value = '';
      peerMarkersInput.value = '';
      peerActionCb.setChecked(false);
      syncUi();
    },
  });
  const peerInputsGrid = ui.h('div', 'un-qqm-peer-grid');
  peerInputsGrid.append(
    fieldBox(t.tuningPeerQq, peerQqInput),
    fieldBox(t.tuningPeerBotName, peerBotInput),
    fieldBox(t.tuningPeerMarkers, peerMarkersInput),
  );
  const peerAddRow = ui.h('div', 'un-qqm-peer-add-row');
  peerAddRow.append(peerActionCb.el, peerAddBtn);
  peerForm.append(peerInputsGrid, peerAddRow);
  peerBlock.append(peerListEl, peerForm, ui.h('p', 'un-qqm-desc', t.tuningPeerNote));
  wakeAdv.body.append(ignoreBlock, peerBlock);

  wakeSheet.body.append(wakeWordsBlock, wakeToggleGrid, wakeAdv.el);
  root.append(wakeSheet.el);

  // 2a. 抽屉 P：主动发消息（热生效：仅展示首页已配置的白名单好友与监听群，不展开全量通讯录）
  const proactiveSheet = makeFold('tuning-proactive', t.tuningCardProactive, 'nori-mail-folder', t.tuningHotTag, 'on', false);
  const proactiveEnabledCb = ui.checkbox(t.proactiveEnabled, {
    checked: draft.proactive.enabled,
    onChange: checked => {
      draft.proactive.enabled = checked;
      syncUi();
    },
  });
  const proactiveBody = ui.h('div', 'un-qqm-sub-stack');

  const getProactiveWhitelistGroups = () => snap.proactiveWhitelist?.groups ?? snap.groups.filter(g => g.listening);
  const getProactiveWhitelistFriends = () => snap.proactiveWhitelist?.friends ?? [];
  const effectiveProactiveGroupSet = (cfg: ProactiveDraft) => {
    const wl = getProactiveWhitelistGroups().map(g => g.id);
    if (cfg.filterMode !== 'custom') return new Set(wl);
    const picked = new Set(splitIdInput(cfg.allowGroups));
    return new Set(wl.filter(id => picked.has(id)));
  };
  const effectiveProactiveUserSet = (cfg: ProactiveDraft) => {
    const wl = getProactiveWhitelistFriends().map(f => f.id);
    if (cfg.filterMode !== 'custom') return new Set(wl);
    const picked = new Set(splitIdInput(cfg.allowUsers));
    return new Set(wl.filter(id => picked.has(id)));
  };

  const proactiveModeSeg = ui.segmented([
    { value: 'all', label: t.proactiveModeAll },
    { value: 'custom', label: t.proactiveModeCustom },
  ], {
    value: draft.proactive.filterMode,
    size: 'sm',
    onSelect: v => {
      const nextMode = v === 'custom' ? 'custom' : 'all';
      if (nextMode === 'custom' && draft.proactive.filterMode !== 'custom') {
        draft.proactive.allowGroups = getProactiveWhitelistGroups().map(g => g.id).join(', ');
        draft.proactive.allowUsers = getProactiveWhitelistFriends().map(f => f.id).join(', ');
      }
      draft.proactive.filterMode = nextMode;
      syncUi();
    },
  });
  proactiveModeSeg.el.setAttribute('aria-label', t.proactiveFilterMode);
  const proactiveModeBlock = ui.h('div', 'un-qqm-field-block');
  proactiveModeBlock.append(
    ui.h('div', 'un-qqm-field-label', t.proactiveFilterMode),
    proactiveModeSeg.el,
    ui.h('p', 'un-qqm-desc', t.proactiveWhitelistHint),
  );

  const proactiveUsersBlock = ui.h('div', 'un-qqm-field-block');
  proactiveUsersBlock.append(
    ui.h('div', 'un-qqm-field-label', t.proactiveAllowUsers),
    ui.h('p', 'un-qqm-desc', t.proactiveAllowUsersHint),
  );
  const proactiveUserCloud = ui.h('div', 'un-qqm-check-grid');
  proactiveUsersBlock.append(proactiveUserCloud);

  const proactiveGroupsBlock = ui.h('div', 'un-qqm-field-block');
  proactiveGroupsBlock.append(
    ui.h('div', 'un-qqm-field-label', t.proactiveAllowGroups),
    ui.h('p', 'un-qqm-desc', t.proactiveAllowGroupsHint),
  );
  const proactiveGroupFilter = createGroupFilter(ctx, t, () => renderProactiveLists());
  const proactiveGroupCloud = ui.h('div', 'un-qqm-check-grid');
  proactiveGroupsBlock.append(proactiveGroupFilter.bar, proactiveGroupCloud);

  const proactiveAdv = memoFold('proactive', t.tuningAdvProactive);
  const proactiveAllowUnlistedCb = ui.checkbox(t.proactiveAllowUnlisted, {
    checked: draft.proactive.allowUnlisted,
    onChange: checked => {
      draft.proactive.allowUnlisted = checked;
      syncUi();
    },
  });
  proactiveAdv.body.append(
    toggleRow(proactiveAllowUnlistedCb, ui.pill(t.proactiveUnlistedWarnTag, 'plain')),
    ui.h('p', 'un-qqm-desc', t.proactiveAllowUnlistedHint),
  );

  proactiveBody.append(proactiveModeBlock, proactiveUsersBlock, proactiveGroupsBlock, proactiveAdv.el);
  proactiveSheet.body.append(
    ui.h('p', 'un-qqm-desc', t.proactiveSectionHint),
    toggleRow(proactiveEnabledCb),
    proactiveBody,
  );
  root.append(proactiveSheet.el);

  function renderProactiveLists() {
    const disabled = !draft.proactive.enabled;
    const wlFriends = getProactiveWhitelistFriends();
    const pickedUsers = effectiveProactiveUserSet(draft.proactive);
    const savedUsers = effectiveProactiveUserSet(baseline.proactive);
    if (!wlFriends.length) {
      proactiveUserCloud.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.proactiveUsersEmpty));
    } else {
      const dmListening = snap.proactiveWhitelist?.dmListening !== false;
      replaceChoices(proactiveUserCloud, ...wlFriends.map(f => {
        const label = ui.h('label', 'un-qqm-check');
        const box = ui.h('input');
        box.type = 'checkbox';
        box.checked = pickedUsers.has(f.id);
        box.dataset.choice = `dm:${f.id}`;
        box.disabled = disabled;
        box.onchange = () => {
          const nextUsers = new Set(pickedUsers);
          if (box.checked) nextUsers.add(f.id);
          else nextUsers.delete(f.id);
          if (draft.proactive.filterMode !== 'custom') {
            draft.proactive.filterMode = 'custom';
            draft.proactive.allowGroups = [...effectiveProactiveGroupSet(draft.proactive)].join(', ');
            proactiveModeSeg.setValue('custom');
          }
          draft.proactive.allowUsers = [...nextUsers].join(', ');
          syncUi();
        };
        const display = f.remark && f.nickname && f.remark !== f.nickname
          ? `${f.remark} (${f.nickname}) · ${f.id}`
          : f.name && f.name !== f.id ? `${f.name} · ${f.id}` : f.id;
        const textEl = ui.h('span', null, display);
        tintChannel(textEl, f.id, 'dm');
        label.append(box, textEl);
        if (!dmListening) label.append(ctx.ui.h('small', null, t.proactiveDmNotListening));
        if (savedUsers.has(f.id) !== pickedUsers.has(f.id)) label.append(ctx.ui.h('small', 'un-qqm-change', t.pending));
        return label;
      }));
    }

    const wlGroups = getProactiveWhitelistGroups();
    const pickedGroups = effectiveProactiveGroupSet(draft.proactive);
    const savedGroups = effectiveProactiveGroupSet(baseline.proactive);
    if (!wlGroups.length) {
      proactiveGroupFilter.bar.hidden = true;
      proactiveGroupCloud.classList.remove('is-scroll');
      proactiveGroupCloud.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.proactiveGroupsEmpty));
      return;
    }
    const { items, large } = proactiveGroupFilter.apply(wlGroups, pickedGroups);
    proactiveGroupCloud.classList.toggle('is-scroll', large);
    if (!items.length) {
      proactiveGroupCloud.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningGroupNoMatch));
      return;
    }
    replaceChoices(proactiveGroupCloud, ...items.map(g =>
      groupCheck(ctx, t, g, pickedGroups.has(g.id), savedGroups.has(g.id), () => {
        const nextGroups = new Set(pickedGroups);
        if (nextGroups.has(g.id)) nextGroups.delete(g.id);
        else nextGroups.add(g.id);
        if (draft.proactive.filterMode !== 'custom') {
          draft.proactive.filterMode = 'custom';
          draft.proactive.allowUsers = [...effectiveProactiveUserSet(draft.proactive)].join(', ');
          proactiveModeSeg.setValue('custom');
        }
        draft.proactive.allowGroups = [...nextGroups].join(', ');
        syncUi();
      }, disabled)));
  }

  // 2b. 抽屉 L：聊天频率与防刷屏（热生效：实时额度 + 4 档预设 + 分类参数 + 按群覆盖）
  const limitsSheet = makeFold('tuning-limits', t.tuningCardLimits, 'nori-shield-alert', t.tuningHotTag, 'on', true);
  let limitWindows: LimitWindowsSnapshot = snap.limitWindows ?? { fetchedAtMs: Date.now(), channels: [] };
  let limitWindowsClientMs = Date.now();
  let selectedQuotaKey = '';
  let quotaRefreshing = false;
  let quotaTickTimer = false;
  let quotaPollTicks = 0;
  let forceCustomPreset = detectLimitPreset(draft.limits) === 'custom';

  const presetLabelOf = (p: LimitPresetId) =>
    p === 'quiet' ? t.limitPresetQuiet
      : p === 'daily' ? t.limitPresetDaily
        : p === 'active' ? t.limitPresetActive
          : t.limitPresetCustom;
  const presetDescOf = (p: LimitPresetId) =>
    p === 'quiet' ? t.limitPresetQuietDesc
      : p === 'daily' ? t.limitPresetDailyDesc
        : p === 'active' ? t.limitPresetActiveDesc
          : t.limitPresetCustomDesc;

  // 实时发送额度卡片
  const quotaCard = ui.h('div', 'un-qqm-quota-card');
  const quotaHead = ui.h('div', 'un-qqm-quota-head');
  const quotaTitleRow = ui.h('div', 'un-qqm-title-group');
  quotaTitleRow.append(svgIcon(doc, 'nori-chats', 14, 'un-qqm-icon'), ui.h('span', 'un-qqm-field-label', t.quotaCardTitle));
  const quotaBadges = ui.h('div', 'un-qqm-actions');
  const quotaPresetPill = ui.pill('', 'plain');
  const quotaOverridePill = ui.pill(t.quotaOverriddenTag, 'on');
  const quotaRefreshBtn = qqmBtn(ctx, t.refreshLog, 'nori-petal-refresh', {
    size: 'sm',
    iconOnly: true,
    onClick: () => { void refreshLimitWindows(); },
  });
  quotaBadges.append(quotaPresetPill, quotaOverridePill, quotaRefreshBtn);
  quotaHead.append(quotaTitleRow, quotaBadges);
  const quotaChanRow = ui.h('div', 'un-qqm-quota-chans');
  const quotaBarTrack = ui.h('div', 'un-qqm-progress-track un-qqm-quota-track');
  quotaBarTrack.setAttribute('role', 'progressbar');
  quotaBarTrack.setAttribute('aria-valuemin', '0');
  const quotaBarFill = ui.h('div', 'un-qqm-progress-fill');
  quotaBarTrack.append(quotaBarFill);
  const quotaHeaderText = ui.h('div', 'un-qqm-quota-header un-qqm-tabular');
  const quotaLinesEl = ui.h('div', 'un-qqm-quota-lines');
  const quotaNotesEl = ui.h('div', 'un-qqm-quota-notes');
  const quotaEmptyEl = ui.h('p', 'un-qqm-desc');
  quotaCard.append(quotaHead, quotaChanRow, quotaBarTrack, quotaHeaderText, quotaLinesEl, quotaNotesEl, quotaEmptyEl);

  // 4 档全局预设
  const limitPresetSeg = ui.segmented([
    { value: 'quiet', label: t.limitPresetQuiet },
    { value: 'daily', label: t.limitPresetDaily },
    { value: 'active', label: t.limitPresetActive },
    { value: 'custom', label: t.limitPresetCustom },
  ], {
    value: forceCustomPreset ? 'custom' : detectLimitPreset(draft.limits),
    size: 'sm',
    onSelect: v => {
      if (v === 'custom') {
        forceCustomPreset = true;
        limitsAdv.el.open = true;
        syncUi();
        return;
      }
      const preset = v as ConcreteLimitPresetId;
      forceCustomPreset = false;
      draft.limits = applyLimitPresetToLimits(draft.limits, preset);
      hydrateLimitInputs(false);
      syncUi();
    },
  });
  const limitPresetDesc = ui.h('p', 'un-qqm-preview-line');
  const limitPresetBlock = ui.h('div', 'un-qqm-field-block');
  limitPresetBlock.append(limitPresetSeg.el, limitPresetDesc);

  // 4 类固定时间窗参数（可折叠）
  const limitsAdv = memoFold('limits', t.tuningAdvLimits);
  if (forceCustomPreset) limitsAdv.el.open = true;
  const limitInputs = {} as Record<LimitKey, HTMLInputElement>;
  const makeLimitInput = (key: LimitKey, extraError?: (n: number) => string) => {
    const [, min, max] = LIMIT_RANGES[key];
    const el = numInput(draft.limits[key], min, max, v => {
      draft.limits[key] = v;
      forceCustomPreset = detectLimitPreset(draft.limits) === 'custom';
      syncUi();
    }, extraError);
    limitInputs[key] = el;
    return el;
  };
  for (const key of ['maxSendsPer5Minutes', 'maxGroupPer10Minutes', 'repeatSec', 'maxPer180Sec', 'maxPer40Minutes', 'minIntervalSec', 'maxQuickFollows', 'backoffBaseSec', 'backoffMaxSec', 'resetQuietMinutes', 'maxDaily', 'resetHour', 'maxGlobalPer5Sec', 'maxGlobalPerMinute'] as const) {
    if (key === 'backoffMaxSec') {
      makeLimitInput(key, n => (n < draft.limits.backoffBaseSec ? t.tuningBadBackoffOrder : ''));
    } else {
      makeLimitInput(key);
    }
  }
  const muteOnConflictCb = ui.checkbox(t.muteOnConflict, {
    checked: draft.limits.muteOnConflict,
    onChange: checked => { draft.limits.muteOnConflict = checked; syncUi(); },
  });
  const pauseAfterErrorCb = ui.checkbox(t.pauseAfterError, {
    checked: draft.limits.pauseAfterError,
    onChange: checked => { draft.limits.pauseAfterError = checked; syncUi(); },
  });

  const makeLimitSec = (title: string, note: string | undefined, nodes: HTMLElement[]) => {
    const sec = ui.h('div', 'un-qqm-limit-sec');
    sec.append(ui.h('div', 'un-qqm-field-label', title));
    if (note) sec.append(ui.h('p', 'un-qqm-desc', note));
    for (const n of nodes) sec.append(n);
    return sec;
  };
  const sendGrid = ui.h('div', 'un-qqm-form-grid');
  sendGrid.append(fieldBox(t.maxSendsPer5Minutes, limitInputs.maxSendsPer5Minutes));
  const grpWakeGrid = ui.h('div', 'un-qqm-form-grid');
  grpWakeGrid.append(
    fieldBox(t.maxGroupPer10Minutes, limitInputs.maxGroupPer10Minutes),
    fieldBox(t.repeatSec, limitInputs.repeatSec),
  );
  const personGrid = ui.h('div', 'un-qqm-form-grid');
  personGrid.append(
    fieldBox(t.minIntervalSec, limitInputs.minIntervalSec),
    fieldBox(t.maxQuickFollows, limitInputs.maxQuickFollows),
    fieldBox(t.maxPer180Sec, limitInputs.maxPer180Sec),
    fieldBox(t.maxPer40Minutes, limitInputs.maxPer40Minutes),
    fieldBox(t.backoffBaseSec, limitInputs.backoffBaseSec),
    fieldBox(t.backoffMaxSec, limitInputs.backoffMaxSec),
    fieldBox(t.resetQuietMinutes, limitInputs.resetQuietMinutes),
    fieldBox(t.maxDaily, limitInputs.maxDaily),
    fieldBox(t.resetHour, limitInputs.resetHour),
  );
  const globalGrid = ui.h('div', 'un-qqm-form-grid');
  globalGrid.append(
    fieldBox(t.maxGlobalPer5Sec, limitInputs.maxGlobalPer5Sec),
    fieldBox(t.maxGlobalPerMinute, limitInputs.maxGlobalPerMinute),
  );
  const globalGuards = ui.h('div', 'un-qqm-toggle-grid');
  globalGuards.append(toggleRow(muteOnConflictCb), toggleRow(pauseAfterErrorCb));
  limitsAdv.body.append(
    makeLimitSec(t.limitSecSendTitle, t.limitSecSendNote, [sendGrid]),
    makeLimitSec(t.limitSecGroupTitle, t.limitSecGroupNote, [grpWakeGrid]),
    makeLimitSec(t.limitSecPersonTitle, undefined, [personGrid]),
    makeLimitSec(t.limitSecGlobalTitle, undefined, [globalGrid, globalGuards]),
  );

  // 按群独立覆盖规则
  const overrideBlock = ui.h('div', 'un-qqm-field-block un-qqm-peer-block');
  overrideBlock.append(
    ui.h('div', 'un-qqm-field-label', t.groupOverrideTitle),
    ui.h('p', 'un-qqm-desc', t.groupOverrideDesc),
  );
  const overrideListEl = ui.h('div', 'un-qqm-override-list');
  const overrideGlobalHint = ui.h('p', 'un-qqm-compat-note');
  const overrideAddBar = ui.h('div', 'un-qqm-override-add');
  const overrideGroupSelect = doc.createElement('select');
  overrideGroupSelect.className = 'field';
  overrideGroupSelect.setAttribute('aria-label', t.groupOverrideSelectGroup);
  const overrideManualInput = ui.input({ placeholder: t.groupOverrideManualPlaceholder, cls: 'mono' });
  overrideManualInput.setAttribute('aria-label', t.groupOverrideManualPlaceholder);
  const overridePresetSelect = doc.createElement('select');
  overridePresetSelect.className = 'field';
  overridePresetSelect.setAttribute('aria-label', t.tuningPresetsLabel);
  for (const [val, label] of [
    ['quiet', t.limitPresetQuiet],
    ['active', t.limitPresetActive],
    ['daily', t.limitPresetDaily],
    ['custom', t.limitPresetCustom],
  ] as const) {
    const opt = doc.createElement('option');
    opt.value = val;
    opt.textContent = label;
    overridePresetSelect.append(opt);
  }
  overrideGroupSelect.addEventListener('change', () => {
    overrideManualInput.hidden = overrideGroupSelect.value !== '__manual__';
    if (!overrideManualInput.hidden) overrideManualInput.focus();
  }, { signal });
  const overrideAddBtn = qqmBtn(ctx, t.groupOverrideAdd, 'nori-sprout-plus', {
    size: 'sm',
    onClick: () => {
      const targetId = overrideGroupSelect.value === '__manual__'
        ? overrideManualInput.value.trim()
        : overrideGroupSelect.value.trim();
      if (!isValidQqId(targetId)) {
        ui.toast(t.tuningBadQq, 'bad');
        overrideManualInput.hidden = false;
        overrideManualInput.focus();
        return;
      }
      if (draft.groupLimits[targetId]) {
        overridePresetSelect.focus();
        return;
      }
      const preset = overridePresetSelect.value as LimitPresetId;
      draft.groupLimits[targetId] = preset === 'custom'
        ? {
          preset: 'custom',
          maxSendsPer5Minutes: draft.limits.maxSendsPer5Minutes,
          maxGroupPer10Minutes: draft.limits.maxGroupPer10Minutes,
          maxPer180Sec: draft.limits.maxPer180Sec,
          minIntervalSec: draft.limits.minIntervalSec,
        }
        : { preset };
      overrideManualInput.value = '';
      renderGroupOverrides();
      syncUi();
    },
  });
  overrideAddBar.append(overrideGroupSelect, overrideManualInput, overridePresetSelect, overrideAddBtn);
  overrideBlock.append(overrideListEl, overrideGlobalHint, overrideAddBar);

  limitsSheet.body.append(quotaCard, limitPresetBlock, limitsAdv.el, overrideBlock);
  root.append(limitsSheet.el);

  // 2c. 抽屉 S：分段发送（热生效：独立开关 + 共号冲突提醒 + 节奏/条数/停顿上限）
  const splitSheet = makeFold('tuning-split', t.tuningCardSplit, 'nori-chats', t.tuningHotTag, 'on', false);
  const splitIntro = ui.h('p', 'un-qqm-desc', t.splitSectionHint);
  const splitConflictBanner = ui.h('p', 'un-qqm-compat-banner', t.splitSharedConflictWarn);
  splitConflictBanner.setAttribute('role', 'note');
  const splitSigNotice = ui.h('p', 'un-qqm-compat-note', t.splitSignatureNotice);
  const splitEnabledCb = ui.checkbox(t.splitEnabled, {
    checked: draft.split.enabled,
    onChange: checked => { draft.split.enabled = checked; syncUi(); },
  });
  const splitAllowSharedCb = ui.checkbox(t.splitAllowShared, {
    checked: draft.split.allowInSharedAccount,
    onChange: checked => { draft.split.allowInSharedAccount = checked; syncUi(); },
  });
  const splitAllowSharedNeedPill = ui.pill(t.splitAllowSharedNeedPill, 'plain');
  const splitToggleGrid = ui.h('div', 'un-qqm-toggle-grid');
  splitToggleGrid.append(
    toggleRow(splitEnabledCb),
    toggleRow(splitAllowSharedCb, splitAllowSharedNeedPill),
  );
  const splitPaceSeg = ui.segmented([
    { value: 'none', label: t.splitPaceNone },
    { value: 'fast', label: t.splitPaceFast },
    { value: 'normal', label: t.splitPaceNormal },
    { value: 'slow', label: t.splitPaceSlow },
  ], {
    value: draft.split.pace,
    size: 'sm',
    onSelect: v => {
      draft.split.pace = v === 'none' || v === 'fast' || v === 'slow' ? v : 'normal';
      syncUi();
    },
  });
  const splitPaceBlock = ui.h('div', 'un-qqm-field-block');
  splitPaceBlock.append(ui.h('div', 'un-qqm-field-label', t.splitPace), splitPaceSeg.el, ui.h('p', 'un-qqm-desc', t.splitPaceHint));
  const splitMaxPartsInput = numInput(draft.split.maxParts, 2, 6, v => { draft.split.maxParts = v; syncUi(); });
  const splitMaxTotalSecInput = numInput(draft.split.maxTotalSec, 0, 30, v => { draft.split.maxTotalSec = v; syncUi(); });
  const splitGrid = ui.h('div', 'un-qqm-form-grid');
  splitGrid.append(
    fieldBox(t.splitMaxParts, splitMaxPartsInput),
    fieldBox(t.splitMaxTotalSec, splitMaxTotalSecInput),
  );
  const splitRuleHint = ui.h('p', 'un-qqm-desc', t.splitRuleHint);
  const splitBody = ui.h('div', 'un-qqm-sub-stack');
  splitBody.append(splitPaceBlock, splitGrid, splitRuleHint);
  splitSheet.body.append(splitIntro, splitConflictBanner, splitSigNotice, splitToggleGrid, splitBody);
  root.append(splitSheet.el);

  // 3. 抽屉 B：主动旁听（首屏：总开关 + 允许旁听的群；折叠：兴趣词、活跃时段、门槛与冷却）
  const ambSheet = makeFold('tuning-ambient', t.tuningCardAmbient, 'nori-chats', t.tuningHotTag, 'on', false);
  const ambUnsupportedPill = ui.pill(t.standardUnsupportedShort, 'plain');
  ambSheet.el.querySelector('summary > h3')?.append(ambUnsupportedPill);

  const ambEnabledCb = ui.checkbox(t.ambientEnabled, {
    checked: draft.ambient.enabled,
    onChange: checked => {
      draft.ambient.enabled = checked;
      syncUi();
    },
  });

  const ambGroupsBlock = ui.h('div', 'un-qqm-field-block');
  ambGroupsBlock.append(ui.h('div', 'un-qqm-field-label', t.ambientGroups));
  const ambGroupFilter = createGroupFilter(ctx, t, () => renderAmbientGroups());
  const ambGroupCloud = ui.h('div', 'un-qqm-group-pick');
  ambGroupsBlock.append(ambGroupFilter.bar, ambGroupCloud);

  const ambAdv = memoFold('ambient', t.tuningAdvAmbient);
  const ambKwBlock = ui.h('div', 'un-qqm-field-block');
  ambKwBlock.append(ui.h('div', 'un-qqm-field-label', t.ambientKeywords));
  const ambKwEditor = createChipEditor(ctx, {
    onPendingChange: syncUi,
    initial: splitTokenInput(draft.ambient.keywords),
    placeholder: t.tuningAmbientKeywordsPlaceholder,
    addLabel: t.stickersAddTag,
    removePrefix: t.removeItem,
    onChange: vals => {
      draft.ambient.keywords = vals.join(', ');
      syncUi();
    },
  });
  ambKwBlock.append(ambKwEditor.el);

  const ambGrid = ui.h('div', 'un-qqm-form-grid');
  const ambHoursInput = ui.input({
    value: draft.ambient.hours,
    placeholder: '10:00-23:00',
    cls: 'mono',
    onInput: () => { draft.ambient.hours = ambHoursInput.value.trim(); syncUi(); },
  });
  const ambCooldownInput = numInput(draft.ambient.cooldownMin, 5, 720, v => { draft.ambient.cooldownMin = v; syncUi(); });
  const ambMaxDayInput = numInput(draft.ambient.maxPerDay, 1, 50, v => { draft.ambient.maxPerDay = v; syncUi(); });
  const ambSpeakersInput = numInput(draft.ambient.minSpeakers, 2, 10, v => { draft.ambient.minSpeakers = v; syncUi(); });
  const ambMessagesInput = numInput(draft.ambient.minMessages, 3, 30, v => { draft.ambient.minMessages = v; syncUi(); });
  const ambChanceInput = numInput(draft.ambient.fallbackChance, 0, 100, v => { draft.ambient.fallbackChance = v; syncUi(); });
  const ambOwnerQuietInput = numInput(draft.ambient.ownerQuietSec, 0, 3600, v => { draft.ambient.ownerQuietSec = v; syncUi(); });
  const ambSilentCdInput = numInput(draft.ambient.silentCooldownMin, 1, 120, v => { draft.ambient.silentCooldownMin = v; syncUi(); });

  ambGrid.append(
    fieldBox(t.ambientHours, ambHoursInput),
    fieldBox(t.ambientCooldownMin, ambCooldownInput),
    fieldBox(t.ambientMaxPerDay, ambMaxDayInput),
    fieldBox(t.ambientMinSpeakers, ambSpeakersInput),
    fieldBox(t.ambientMinMessages, ambMessagesInput),
    fieldBox(t.ambientFallbackChance, ambChanceInput),
    fieldBox(t.ambientOwnerQuietSec, ambOwnerQuietInput),
    fieldBox(t.ambientSilentCooldownMin, ambSilentCdInput),
  );
  ambAdv.body.append(ambKwBlock, ambGrid);

  const ambStdNote = ui.h('p', 'un-qqm-compat-note', t.tuningAmbientStandardNote);
  const ambBody = ui.h('div', 'un-qqm-sub-stack');
  ambBody.append(ambGroupsBlock, ambAdv.el);
  const ambControlsWrap = ui.h('div', 'un-qqm-sub-stack');
  ambControlsWrap.append(toggleRow(ambEnabledCb), ambBody);
  ambSheet.body.append(ambStdNote, ambControlsWrap);
  root.append(ambSheet.el);

  // 4. 抽屉 C：识图与现场（首屏：入站识图 / 补齐历史；折叠：标准模式推流 + 冷配置共号与现场窗口）
  const mediaSheet = makeFold('tuning-media', t.tuningCardMedia, 'nori-eye', t.tuningMixedTag, 'plain', false);

  const mediaToggleGrid = ui.h('div', 'un-qqm-toggle-grid');
  const mediaCb = ui.checkbox(t.media, {
    checked: draft.media.enabled,
    onChange: checked => { draft.media.enabled = checked; syncUi(); },
  });
  const backfillCb = ui.checkbox(t.backfill, {
    checked: draft.backfill,
    onChange: checked => { draft.backfill = checked; syncUi(); },
  });
  mediaToggleGrid.append(toggleRow(mediaCb), toggleRow(backfillCb));

  const mediaAdv = memoFold('media', t.tuningAdvMedia);
  const coldDivider = ui.h('div', 'un-qqm-cold-head');
  coldDivider.append(ui.h('span', 'un-qqm-field-label', t.prompt), ui.pill(t.tuningColdTag, 'plain'));

  const sharedCb = ui.checkbox(t.shared, {
    checked: draft.sharedAccount.enabled,
    onChange: checked => { draft.sharedAccount.enabled = checked; syncUi(); },
  });
  const sceneGrid = ui.h('div', 'un-qqm-form-grid');
  const maxLinesInput = numInput(draft.scene.maxLines, 10, 100, v => { draft.scene.maxLines = v; syncUi(); });
  const maxTokensInput = numInput(draft.scene.maxTokens, 800, 12000, v => { draft.scene.maxTokens = v; syncUi(); });
  const maxAgeInput = numInput(draft.scene.maxAgeHours, 1, 24, v => { draft.scene.maxAgeHours = v; syncUi(); });
  const sharedLabelInput = ui.input({
    value: draft.sharedAccount.label,
    placeholder: t.sharedLabel,
    onInput: () => { draft.sharedAccount.label = sharedLabelInput.value; syncUi(); },
  });
  sceneGrid.append(
    fieldBox(t.sceneMaxLines, maxLinesInput),
    fieldBox(t.sceneMaxTokens, maxTokensInput),
    fieldBox(t.sceneMaxAgeHours, maxAgeInput),
    fieldBox(t.sharedLabel, sharedLabelInput),
  );
  const stdDeliverySeg = ui.segmented([
    { value: 'incremental', label: t.sceneStandardIncremental },
    { value: 'compact', label: t.sceneStandardCompact },
  ], {
    value: draft.scene.standardMode === 'compact' ? 'compact' : 'incremental',
    size: 'sm',
    onSelect: v => {
      draft.scene.standardMode = v === 'compact' ? 'compact' : 'incremental';
      syncUi();
    },
  });
  const stdDeliveryBlock = ui.h('div', 'un-qqm-field-block');
  stdDeliveryBlock.append(
    ui.h('div', 'un-qqm-field-label', t.sceneStandardMode),
    stdDeliverySeg.el,
  );
  mediaAdv.body.append(stdDeliveryBlock, coldDivider, toggleRow(sharedCb), sceneGrid);

  mediaSheet.body.append(mediaToggleGrid, mediaAdv.el);
  root.append(mediaSheet.el);

  // 5. 抽屉 D：流水账与消化（首屏：总开关 + 消化群勾选与立即消化；折叠：保留天数与触发频控）
  const archSheet = makeFold('tuning-archive', t.tuningCardArchive, 'nori-mail-folder', t.tuningHotTag, 'on', false);

  const archToggleGrid = ui.h('div', 'un-qqm-toggle-grid');
  const archEnabledCb = ui.checkbox(t.archiveEnabled, {
    checked: draft.archive.enabled,
    onChange: checked => { draft.archive.enabled = checked; syncUi(); },
  });
  const digestEnabledCb = ui.checkbox(t.digestEnabled, {
    checked: draft.digest.enabled,
    onChange: checked => { draft.digest.enabled = checked; syncUi(); },
  });
  function digestProblem(reason=snap.digestBlocker) {
    if(snap.mode==='standard')return [t.standardUnsupportedShort,t.tuningDigestUnsupported];
    if(reason==='archive')return [t.digestAccessShort,t.digestArchiveBlock];
    if(reason==='sync')return [t.digestSyncShort,t.digestSyncBlock];
    if(reason==='capability')return [t.digestCapabilityShort,t.digestCapabilityBlock];
    return [t.digestTasksShort,t.digestTasksBlock];
  }
  const digestUnsupportedPill = ui.pill(digestProblem()[0], 'plain');
  archToggleGrid.append(toggleRow(archEnabledCb), toggleRow(digestEnabledCb, digestUnsupportedPill));

  const digestGroupsBlock = ui.h('div', 'un-qqm-field-block');
  digestGroupsBlock.append(ui.h('div', 'un-qqm-field-label', t.digestGroups));
  const digestGroupFilter = createGroupFilter(ctx, t, () => renderDigestGroups());
  const digestGroupList = ui.h('div', 'un-qqm-digest-list');
  digestGroupsBlock.append(ui.h('p','un-qqm-desc',t.digestOnce),digestGroupFilter.bar, digestGroupList);

  const archAdv = memoFold('archive', t.tuningAdvArchive);
  const archParamGrid = ui.h('div', 'un-qqm-form-grid');
  const archDaysInput = numInput(draft.archive.retentionDays, 1, 14, v => { draft.archive.retentionDays = v; syncUi(); });
  const digestBatchInput = numInput(draft.digest.batchMessages, 30, 300, v => { draft.digest.batchMessages = v; syncUi(); });
  const digestIntervalInput = numInput(draft.digest.intervalMin, 30, 720, v => { draft.digest.intervalMin = v; syncUi(); });
  const digestMaxDayInput = numInput(draft.digest.maxPerDay, 1, 24, v => { draft.digest.maxPerDay = v; syncUi(); });
  const digestMaxGlobalDayInput = numInput(draft.digest.maxGlobalPerDay, 1, 100, v => { draft.digest.maxGlobalPerDay = v; syncUi(); });
  archParamGrid.append(
    fieldBox(t.archiveRetentionDays, archDaysInput),
    fieldBox(t.digestBatchMessages, digestBatchInput),
    fieldBox(t.digestIntervalMin, digestIntervalInput),
    fieldBox(t.digestMaxPerDay, digestMaxDayInput),
    fieldBox(t.digestMaxGlobalPerDay, digestMaxGlobalDayInput),
  );
  archAdv.body.append(archParamGrid);

  const digestUnsupportedNote = ui.h('p', 'un-qqm-compat-note', t.tuningDigestUnsupported);
  const digestBody = ui.h('div', 'un-qqm-sub-stack');
  digestBody.append(digestGroupsBlock, archAdv.el);
  archSheet.body.append(digestUnsupportedNote, archToggleGrid, digestBody);
  root.append(archSheet.el);

  // 7. 抽屉 F：机械签名（首屏：总开关 + 开头/末尾 + 签名内容；折叠：模式、连接符、私聊与远程抓取）
  const sigSheet = makeFold('tuning-signature', t.tuningCardSignature, 'nori-pencil', t.tuningHotTag, 'on', false);
  const sigPreview = ui.h('p', 'un-qqm-preview-line');
  const sigEnabledCb = ui.checkbox(t.signatureEnabled, {
    checked: draft.signature.enabled,
    onChange: checked => { draft.signature.enabled = checked; syncUi(); },
  });

  const sigPosSeg = ui.segmented([
    { value: 'prefix', label: t.tuningSigPosPrefix },
    { value: 'suffix', label: t.tuningSigPosSuffix },
  ], {
    value: draft.signature.position,
    size: 'sm',
    onSelect: v => { draft.signature.position = v === 'prefix' ? 'prefix' : 'suffix'; syncUi(); },
  });
  const sigTextInput = ui.textarea({
    rows: 2,
    value: draft.signature.text,
    placeholder: t.tuningSigPlaceholderStatic,
    onInput: () => { draft.signature.text = sigTextInput.value; syncUi(); },
  });
  const sigCoreRow = ui.h('div', 'un-qqm-sig-core');
  sigCoreRow.append(fieldBox(t.signaturePosition, sigPosSeg.el), fieldBox(t.signatureText, sigTextInput));

  const sigAdv = memoFold('signature', t.tuningAdvSignature);
  const sigModeSeg = ui.segmented([
    { value: 'static', label: t.tuningSigModeStatic },
    { value: 'random', label: t.tuningSigModeRandom },
    { value: 'template', label: t.tuningSigModeTemplate },
  ], {
    value: draft.signature.mode,
    size: 'sm',
    onSelect: v => {
      draft.signature.mode = v === 'random' || v === 'template' ? v : 'static';
      syncUi();
    },
  });
  const sigSepSeg = ui.segmented([
    { value: 'none', label: t.tuningSigSepNone },
    { value: 'space', label: t.tuningSigSepSpace },
    { value: 'newline', label: t.tuningSigSepNewline },
  ], {
    value: draft.signature.separator,
    size: 'sm',
    onSelect: v => {
      draft.signature.separator = v === 'space' || v === 'newline' ? v : 'none';
      syncUi();
    },
  });
  const sigDmCb = ui.checkbox(t.signatureApplyToDm, {
    checked: draft.signature.applyToDm,
    onChange: checked => { draft.signature.applyToDm = checked; syncUi(); },
  });
  const sigAdvGrid = ui.h('div', 'un-qqm-form-grid-2');
  sigAdvGrid.append(
    fieldBox(t.signatureMode, sigModeSeg.el),
    fieldBox(t.signatureSeparator, sigSepSeg.el),
  );
  const sigTemplateHelp = ui.h('p', 'un-qqm-desc', t.tuningSigTemplateHelp);
  const sigRemoteInput = ui.input({
    value: draft.signature.remoteUrl,
    placeholder: t.tuningSigRemotePlaceholder,
    cls: 'mono',
    onInput: () => { draft.signature.remoteUrl = sigRemoteInput.value; syncUi(); },
  });
  sigAdv.body.append(
    sigAdvGrid,
    toggleRow(sigDmCb),
    sigTemplateHelp,
    fieldBox(t.signatureRemoteUrl, sigRemoteInput),
    ui.h('p', 'un-qqm-desc', t.tuningSigRemoteNote),
  );

  const sigBody = ui.h('div', 'un-qqm-sub-stack');
  sigBody.append(sigCoreRow, sigAdv.el);
  sigSheet.body.append(sigPreview, toggleRow(sigEnabledCb), sigBody);
  root.append(sigSheet.el);

  // 7b. 抽屉 G：互动与迎新（拍一拍 + 入群迎新，均支持关闭 / 固定短语 / LLM）
  const noticesSheet = makeFold('tuning-notices', t.tuningCardNotices, 'nori-heart-chat', t.tuningHotTag, 'on', false);
  const modeOptsFor = () => [
    { value: 'off', label: t.noticeModeOff },
    { value: 'fixed', label: t.noticeModeFixed },
    { value: 'llm', label: t.noticeModeLlm },
  ];

  const pokeBlock = ui.h('div', 'un-qqm-sub-stack');
  const pokeModeSeg = ui.segmented(modeOptsFor(), {
    value: draft.poke.mode,
    size: 'sm',
    onSelect: v => {
      draft.poke.mode = v === 'fixed' || v === 'llm' ? v : 'off';
      syncUi();
    },
  });
  pokeModeSeg.el.setAttribute('aria-label', t.pokeTitle);
  const pokeModeBlock = ui.h('div', 'un-qqm-field-block');
  pokeModeBlock.append(ui.h('div', 'un-qqm-field-label', t.pokeTitle), pokeModeSeg.el);
  const pokeFixedInput = ui.textarea({
    rows: 2,
    value: draft.poke.fixedReplies,
    placeholder: t.pokeFixedRepliesHint,
    onInput: () => { draft.poke.fixedReplies = pokeFixedInput.value; syncUi(); },
  });
  const pokeLlmInput = ui.textarea({
    rows: 2,
    value: draft.poke.llmPrompt,
    placeholder: t.pokeLlmPromptHint,
    onInput: () => { draft.poke.llmPrompt = pokeLlmInput.value; syncUi(); },
  });
  const pokeIncludeCtxCb = ui.checkbox(t.pokeIncludeContext, {
    checked: draft.poke.includeContext,
    onChange: checked => { draft.poke.includeContext = checked; syncUi(); },
  });
  const pokeAllowDmCb = ui.checkbox(t.pokeAllowDm, {
    checked: draft.poke.allowDm,
    onChange: checked => { draft.poke.allowDm = checked; syncUi(); },
  });
  const pokeCooldownInput = numInput(draft.poke.cooldownSec, 0, 600, v => { draft.poke.cooldownSec = v; syncUi(); });
  const pokeFixedBox = fieldBox(t.pokeFixedReplies, pokeFixedInput);
  const pokeLlmBox = fieldBox(t.pokeLlmPrompt, pokeLlmInput);
  const pokeAllowDmRow = toggleRow(pokeAllowDmCb);
  const pokeIncludeCtxRow = toggleRow(pokeIncludeCtxCb);
  const pokeOptRow = ui.h('div', 'un-qqm-toggle-grid');
  pokeOptRow.append(pokeAllowDmRow, pokeIncludeCtxRow);
  const pokeCdBox = fieldBox(t.pokeCooldownSec, pokeCooldownInput);
  const pokeDetails = ui.h('div', 'un-qqm-sub-stack');
  pokeDetails.append(pokeFixedBox, pokeLlmBox, pokeOptRow, pokeCdBox);
  pokeBlock.append(pokeModeBlock, pokeDetails);

  const welcomeBlock = ui.h('div', 'un-qqm-sub-stack un-qqm-peer-block');
  const welcomeModeSeg = ui.segmented(modeOptsFor(), {
    value: draft.welcome.mode,
    size: 'sm',
    onSelect: v => {
      draft.welcome.mode = v === 'fixed' || v === 'llm' ? v : 'off';
      syncUi();
    },
  });
  welcomeModeSeg.el.setAttribute('aria-label', t.welcomeTitle);
  const welcomeModeBlock = ui.h('div', 'un-qqm-field-block');
  welcomeModeBlock.append(ui.h('div', 'un-qqm-field-label', t.welcomeTitle), welcomeModeSeg.el);
  const welcomeGroupsInput = ui.input({
    value: draft.welcome.groups,
    cls: 'mono',
    placeholder: t.welcomeAllListening,
    onInput: () => { draft.welcome.groups = welcomeGroupsInput.value.trim(); syncUi(); },
  });
  const welcomeFixedInput = ui.textarea({
    rows: 2,
    value: draft.welcome.fixedReplies,
    placeholder: t.welcomeFixedRepliesHint,
    onInput: () => { draft.welcome.fixedReplies = welcomeFixedInput.value; syncUi(); },
  });
  const welcomeLlmInput = ui.textarea({
    rows: 2,
    value: draft.welcome.llmPrompt,
    placeholder: t.welcomeLlmPromptHint,
    onInput: () => { draft.welcome.llmPrompt = welcomeLlmInput.value; syncUi(); },
  });
  const welcomeIncludeCtxCb = ui.checkbox(t.welcomeIncludeContext, {
    checked: draft.welcome.includeContext,
    onChange: checked => { draft.welcome.includeContext = checked; syncUi(); },
  });
  const welcomeMentionCb = ui.checkbox(t.welcomeMentionNewMember, {
    checked: draft.welcome.mentionNewMember,
    onChange: checked => { draft.welcome.mentionNewMember = checked; syncUi(); },
  });
  const welcomeCooldownInput = numInput(draft.welcome.cooldownSec, 0, 600, v => { draft.welcome.cooldownSec = v; syncUi(); });
  const welcomeGroupsBox = fieldBox(t.welcomeGroups, welcomeGroupsInput);
  const welcomeFixedBox = fieldBox(t.welcomeFixedReplies, welcomeFixedInput);
  const welcomeLlmBox = fieldBox(t.welcomeLlmPrompt, welcomeLlmInput);
  const welcomeMentionRow = toggleRow(welcomeMentionCb);
  const welcomeIncludeCtxRow = toggleRow(welcomeIncludeCtxCb);
  const welcomeOptRow = ui.h('div', 'un-qqm-toggle-grid');
  welcomeOptRow.append(welcomeMentionRow, welcomeIncludeCtxRow);
  const welcomeCdBox = fieldBox(t.welcomeCooldownSec, welcomeCooldownInput);
  const welcomeDetails = ui.h('div', 'un-qqm-sub-stack');
  welcomeDetails.append(welcomeGroupsBox, welcomeFixedBox, welcomeLlmBox, welcomeOptRow, welcomeCdBox);
  welcomeBlock.append(welcomeModeBlock, welcomeDetails);

  noticesSheet.body.append(ui.h('p', 'un-qqm-desc', t.noticesSectionHint), pokeBlock, welcomeBlock);
  root.append(noticesSheet.el);

  // 8. 底部统一保存条
  const saveBar = ui.h('section', 'un-qqm-card un-qqm-savebar');
  const saveStatus = ui.h('span', 'un-qqm-save-status');
  saveStatus.setAttribute('role', 'status');
  const saveBtns = ui.h('div', 'un-qqm-actions');
  const discardBtn = qqmBtn(ctx, t.tuningDiscard, undefined, {
    size: 'sm',
    onClick: () => {
      draft = cloneCfg(baseline);
      for(const input of peerInputs)input.value='';
      peerActionCb.setChecked(false);
      saveReport = '';
      hydrateControlsFromDraft();
      syncUi();
    },
  });
  const saveOnlyBtn = qqmBtn(ctx, t.tuningSaveOnly, 'nori-bloom-check', {
    size: 'sm',
    onClick: () => { void submitSave(false); },
  });
  const savePrimaryBtn = qqmBtn(ctx, t.tuningSaveHot, 'nori-bloom-check', {
    variant: 'primary',
    size: 'sm',
    onClick: () => {
      const { hasCold } = computeDiff();
      void submitSave((hasCold || pendingRestart.size > 0) && snap.enabled);
    },
  });
  saveBtns.append(discardBtn, saveOnlyBtn, savePrimaryBtn);
  saveBar.append(saveStatus, saveBtns);
  root.append(saveBar);

  ctx.root.append(root);

  const thresholds = {
    daily: {
      hours: '10:00-23:00', cooldownMin: 45, maxPerDay: 4, minSpeakers: 3, minMessages: 6,
      fallbackChance: 12, ownerQuietSec: 120, silentCooldownMin: 10,
    },
    test: {
      hours: '09:00-23:59', cooldownMin: 5, maxPerDay: 20, minSpeakers: 2, minMessages: 4,
      fallbackChance: 35, ownerQuietSec: 60, silentCooldownMin: 3,
    },
  };
  let previewing = false;
  async function applyPreset(kind: 'quiet' | 'daily' | 'test', label: string, tip: string) {
    if (saving || previewing || signal.aborted || snap.mode === 'standard') return;
    const values = kind === 'quiet' ? null : thresholds[kind];
    const body = [tip, values && fillTemplate(t.tuningPresetPreview, values), t.tuningPresetDraft].filter(Boolean).join(' ');
    previewing = true;
    try {
      if (!await confirmChange(ctx, { title: label, body }) || signal.aborted || saving) return;
    } finally {
      previewing = false;
    }
    // 只回填预设涉及的字段，保留未提交的词条及其他分组的无效输入。
    if (kind !== 'daily') draft.ambient.enabled = kind === 'test';
    ambEnabledCb.setChecked(draft.ambient.enabled);
    if (values) {
      draft.media.enabled = true;
      mediaCb.setChecked(true);
      Object.assign(draft.ambient, values);
      hydrateThresholds(false);
    }
    syncUi();
    ui.toast(fillTemplate(t.tuningPresetApplied, { name: label }));
  }

  function renderAmbientGroups() {
    const picked = new Set(splitIdInput(draft.ambient.groups));
    if (!snap.groups.length) {
      ambGroupFilter.bar.hidden = true;
      ambGroupCloud.classList.remove('is-scroll');
      ambGroupCloud.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningAmbientGroupsEmpty));
      return;
    }
    const { items, large } = ambGroupFilter.apply(snap.groups, picked);
    ambGroupCloud.classList.toggle('is-scroll', large);
    if (!items.length) {
      ambGroupCloud.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningGroupNoMatch));
      return;
    }
    const saved=new Set(splitIdInput(baseline.ambient.groups));
    const ambUnsupported = snap.mode === 'standard' || (snap.online && snap.ambientSupported === false);
    replaceChoices(ambGroupCloud, ...items.map(g =>
      groupCheck(ctx,t,g,picked.has(g.id),saved.has(g.id),()=>{
        const next = new Set(splitIdInput(draft.ambient.groups));
        if (next.has(g.id)) next.delete(g.id);
        else next.add(g.id);
        draft.ambient.groups = [...next].join(', ');
        syncUi();
      }, ambUnsupported)));
  }

  let digestingGroup = snap.digestingGroup ?? '';
  let digestUnknown=false;
  const digestResult=new Map<string,string>();
  let digestPollScheduled = false;
  function ensureDigestPoll() {
    if (!digestingGroup || digestPollScheduled || signal.aborted) return;
    digestPollScheduled = true;
    ctx.timeout(() => { void pollDigestStatus(); }, 1500);
  }
  async function pollDigestStatus() {
    digestPollScheduled = false;
    if (signal.aborted) return;
    try {
      const st = await ctx.invoke<{ digestingGroup: string; archiveStats: ArchiveStats }>('digestStatus', []);
      if (signal.aborted) return;
      if (st.archiveStats) snap.archiveStats = st.archiveStats;
      digestUnknown=false;
      digestingGroup = st.digestingGroup || '';
      syncUi();
      if (digestingGroup) ensureDigestPoll();
    } catch {
      if (digestingGroup && !signal.aborted) {
        digestUnknown=true;renderDigestGroups();ensureDigestPoll();
      }
    }
  }
  async function triggerDigestNow(groupId: string) {
    if (digestingGroup || signal.aborted) return;
    digestingGroup = groupId;
    digestResult.delete(groupId);
    renderDigestGroups();
    try {
      const res = await ctx.invoke<{
        ok: boolean;
        reason?: string;
        digestBlocker?:string;
        model?: string;
        addedMembers?: number;
        addedGlossary?: number;
        addedPartner?: number;
        digestingGroup?: string;
        archiveStats?: ArchiveStats;
      }>('digestNow', [groupId]);
      if (signal.aborted) return;
      if (res.archiveStats) snap.archiveStats = res.archiveStats;
      if (res.ok) {
        const hasPartner = (res.addedPartner ?? 0) > 0;
        const msg = hasPartner
          ? fillTemplate(t.tuningDigestDonePartner, {
            group: groupId,
            members: res.addedMembers ?? 0,
            glossary: res.addedGlossary ?? 0,
            partner: res.addedPartner ?? 0,
          })
          : fillTemplate(t.tuningDigestDone, {
            group: groupId,
            members: res.addedMembers ?? 0,
            glossary: res.addedGlossary ?? 0,
          });
        digestResult.set(groupId,msg);
        ui.toast(res.model ? `${msg} (${res.model})` : msg);
      } else if (res.reason === 'busy') {
        ui.toast(t.tuningDigestBusy);
        digestingGroup = res.digestingGroup || '';
        if (digestingGroup) ensureDigestPoll();
        return;
      } else if (res.reason === 'not-ready') {
        digestResult.set(groupId,t.tuningDigestNotReady);
        ui.toast(t.tuningDigestNotReady);
      } else if (res.reason === 'unsupported'||res.reason==='access-sync') {
        snap.digestBlocker=res.reason==='access-sync'?'sync':res.digestBlocker;
        snap.digestSupported=false;
        const note=digestProblem()[1];
        digestResult.set(groupId,note);
        ui.toast(note, 'bad');
        syncUi();
      } else {
        digestResult.set(groupId,res.reason||t.error);
        ui.toast(res.reason || t.error, 'bad');
      }
      digestingGroup = res.digestingGroup || '';
    } catch (e) {
      digestUnknown=true;
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.error, 'bad');
    } finally {
      if (!signal.aborted) {
        syncUi();
        if (digestingGroup) ensureDigestPoll();
      }
    }
  }

  function renderDigestGroups() {
    const picked = new Set(splitIdInput(draft.digest.groups));
    if (!snap.groups.length) {
      digestGroupFilter.bar.hidden = true;
      digestGroupList.classList.remove('is-scroll');
      digestGroupList.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningAmbientGroupsEmpty));
      return;
    }
    const { items, large } = digestGroupFilter.apply(snap.groups, picked);
    digestGroupList.classList.toggle('is-scroll', large);
    if (!items.length) {
      digestGroupList.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningGroupNoMatch));
      return;
    }
    const saved=new Set(splitIdInput(baseline.digest.groups));
    const digestUnsupported = snap.mode === 'standard' || (snap.online && !snap.digestSupported);
    replaceChoices(digestGroupList, ...items.map(g => {
      const row = ui.h('div', 'un-qqm-digest-row');
      const chip=groupCheck(ctx,t,g,picked.has(g.id),saved.has(g.id),()=>{
        const next = new Set(splitIdInput(draft.digest.groups));
        if (next.has(g.id)) next.delete(g.id);
        else next.add(g.id);
        draft.digest.groups = [...next].join(', ');
        syncUi();
      }, digestUnsupported);

      const stat = snap.archiveStats.groups[g.id];
      const meta = ui.h(
        'span',
        'un-qqm-digest-meta un-qqm-tabular',
        fillTemplate(t.tuningArchiveGroupMeta, {
          messages: stat?.messages ?? 0,
          undigested: stat?.undigested ?? 0,
          digests: stat?.digests ?? 0,
        }),
      );

      const nowBtn = qqmBtn(
        ctx,
        digestingGroup === g.id ? t.tuningDigestRunning : t.tuningDigestNow,
        'nori-star-lens',
        {
          size: 'sm',
          onClick: () => { void triggerDigestNow(g.id); },
        },
      );
      nowBtn.disabled = digestUnsupported || !snap.online || !snap.digestSupported || !stat || stat.undigested < 5 || !!digestingGroup;
      const live=digestUnsupported?digestProblem()[0]:digestingGroup===g.id?digestUnknown?t.pollInterrupted:t.tuningDigestRunning:
        !baseline.archive.enabled||!baseline.digest.enabled?t.digestOff:!saved.has(g.id)?t.digestNotAllowed:
        !snap.online?t.disconnected:!snap.digestSupported?t.digestUnavailable:!g.listening?t.notListening:t.digestWaiting;
      const reason=digestUnsupported?'':!snap.online?t.disconnected:!snap.digestSupported?t.digestUnavailable:digestingGroup?t.tuningDigestBusy:
        !stat||stat.undigested<5?t.digestMin:'';
      meta.prepend(ui.h('strong',null,live));
      if(reason&&reason!==live&&digestingGroup!==g.id)meta.append(ui.h('small',null,reason));
      if(digestResult.has(g.id))meta.append(ui.h('small',null,digestResult.get(g.id)));
      nowBtn.dataset.choice='once:'+g.id;

      row.append(chip, meta, nowBtn);
      return row;
    }));
  }

  function hydrateThresholds(keepInput: boolean) {
    ambHoursInput.value = draft.ambient.hours;
    const fields = [
      [ambCooldownInput, draft.ambient.cooldownMin], [ambMaxDayInput, draft.ambient.maxPerDay],
      [ambSpeakersInput, draft.ambient.minSpeakers], [ambMessagesInput, draft.ambient.minMessages],
      [ambChanceInput, draft.ambient.fallbackChance], [ambOwnerQuietInput, draft.ambient.ownerQuietSec],
      [ambSilentCdInput, draft.ambient.silentCooldownMin],
    ] as const;
    for (const [input, value] of fields) {
      if (!keepInput || input.validity.valid) input.value = String(value);
    }
  }

  function hydrateLimitInputs(keepInput: boolean) {
    for (const key of LIMIT_KEYS) {
      const input = limitInputs[key];
      if (input && (!keepInput || input.validity.valid)) input.value = String(draft.limits[key]);
    }
    muteOnConflictCb.setChecked(draft.limits.muteOnConflict);
    pauseAfterErrorCb.setChecked(draft.limits.pauseAfterError);
    forceCustomPreset = detectLimitPreset(draft.limits) === 'custom';
  }

  function renderOverrideAddOptions() {
    const prev = overrideGroupSelect.value;
    const avail = snap.groups.filter(g => !draft.groupLimits[g.id]);
    const opts: HTMLOptionElement[] = [];
    for (const g of avail) {
      const o = doc.createElement('option');
      o.value = g.id;
      o.textContent = g.name === g.id ? g.id : `${g.name} · ${g.id}`;
      opts.push(o);
    }
    const manual = doc.createElement('option');
    manual.value = '__manual__';
    manual.textContent = t.groupOverrideManualOption;
    opts.push(manual);
    overrideGroupSelect.replaceChildren(...opts);
    if (prev && opts.some(o => o.value === prev)) overrideGroupSelect.value = prev;
    else overrideGroupSelect.value = avail[0]?.id ?? '__manual__';
    overrideManualInput.hidden = overrideGroupSelect.value !== '__manual__';
  }

  function renderGroupOverrides() {
    renderOverrideAddOptions();
    const ids = Object.keys(draft.groupLimits).sort((a, b) => a.localeCompare(b));
    if (!ids.length) {
      overrideListEl.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.groupOverrideEmpty));
      return;
    }
    overrideListEl.replaceChildren(...ids.map(gid => {
      const entry = draft.groupLimits[gid];
      const meta = snap.groups.find(g => g.id === gid);
      const row = ui.h('div', 'un-qqm-override-row');
      const head = ui.h('div', 'un-qqm-override-head');
      const title = ui.h('span', 'un-qqm-override-name', meta && meta.name !== gid ? `${meta.name} · ${gid}` : gid);
      tintChannel(title, gid);
      const seg = ui.segmented([
        { value: 'quiet', label: t.limitPresetQuiet },
        { value: 'daily', label: t.limitPresetDaily },
        { value: 'active', label: t.limitPresetActive },
        { value: 'custom', label: t.limitPresetCustom },
      ], {
        value: entry.preset,
        size: 'sm',
        onSelect: v => {
          const nextPreset = v as LimitPresetId;
          if (nextPreset === 'custom') {
            const eff = resolveEffectiveGroupLimits(draft.limits, entry);
            draft.groupLimits[gid] = {
              preset: 'custom',
              maxSendsPer5Minutes: eff.maxSendsPer5Minutes,
              maxGroupPer10Minutes: eff.maxGroupPer10Minutes,
              maxPer180Sec: eff.maxPer180Sec,
              minIntervalSec: eff.minIntervalSec,
            };
          } else {
            draft.groupLimits[gid] = { preset: nextPreset };
          }
          renderGroupOverrides();
          syncUi();
        },
      });
      const rmBtn = qqmBtn(ctx, t.groupOverrideRemove, 'nori-ink-cross', {
        size: 'sm',
        iconOnly: true,
        onClick: () => {
          delete draft.groupLimits[gid];
          renderGroupOverrides();
          syncUi();
        },
      });
      head.append(title, seg.el, rmBtn);
      row.append(head);

      if (entry.preset === 'custom') {
        const eff = resolveEffectiveGroupLimits(draft.limits, entry);
        const grid = ui.h('div', 'un-qqm-form-grid');
        const spec: Array<[typeof GROUP_OVERRIDE_NUM_KEYS[number], string]> = [
          ['maxSendsPer5Minutes', t.groupOverrideSends],
          ['maxGroupPer10Minutes', t.groupOverrideWakes],
          ['maxPer180Sec', t.groupOverridePerson],
          ['minIntervalSec', t.groupOverrideGap],
        ];
        for (const [k, label] of spec) {
          const [, min, max] = LIMIT_RANGES[k];
          const inp = numInput(entry[k] ?? eff[k], min, max, v => {
            if (draft.groupLimits[gid]?.preset === 'custom') {
              draft.groupLimits[gid][k] = v;
              syncUi();
            }
          });
          grid.append(fieldBox(label, inp));
        }
        row.append(grid);
      } else {
        const eff = resolveEffectiveGroupLimits(draft.limits, entry);
        row.append(ui.h('p', 'un-qqm-desc un-qqm-tabular', fillTemplate(t.groupOverrideSummary, {
          sends: eff.maxSendsPer5Minutes,
          groupWakes: eff.maxGroupPer10Minutes,
          person: eff.maxPer180Sec,
          gap: eff.minIntervalSec,
        })));
      }
      return row;
    }));
  }

  function renderQuotaCard() {
    const channels = limitWindows.channels;
    if (!channels.length) {
      quotaChanRow.hidden = true;
      quotaBarTrack.hidden = true;
      quotaHeaderText.hidden = true;
      quotaLinesEl.hidden = true;
      quotaNotesEl.hidden = true;
      quotaPresetPill.hidden = true;
      quotaOverridePill.hidden = true;
      quotaEmptyEl.hidden = false;
      quotaEmptyEl.textContent = snap.online ? t.quotaEmptyChannels : t.quotaOfflineNote;
      return;
    }
    const keyOf = (c: ChannelLimitWindow) => `${c.kind}:${c.id}`;
    if (!selectedQuotaKey || !channels.some(c => keyOf(c) === selectedQuotaKey)) {
      const hottest = [...channels].sort((a, b) => (b.window.used - a.window.used) || (Number(b.listening) - Number(a.listening)))[0];
      selectedQuotaKey = keyOf(hottest);
    }
    const active = channels.find(c => keyOf(c) === selectedQuotaKey) ?? channels[0];
    quotaEmptyEl.hidden = snap.online;
    quotaEmptyEl.textContent = t.quotaOfflineNote;
    quotaBarTrack.hidden = false;
    quotaHeaderText.hidden = false;
    quotaLinesEl.hidden = false;
    quotaPresetPill.hidden = false;
    quotaPresetPill.textContent = presetLabelOf(active.preset);
    quotaOverridePill.hidden = !active.overridden;

    quotaChanRow.hidden = channels.length < 2;
    if (channels.length >= 2) {
      replaceChoices(quotaChanRow, ...channels.map(c => {
        const key = keyOf(c);
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'un-qqm-chip-btn un-qqm-tabular';
        btn.dataset.choice = key;
        const isSel = key === selectedQuotaKey;
        btn.setAttribute('aria-pressed', String(isSel));
        btn.classList.toggle('is-active', isSel);
        btn.textContent = `${c.name} · ${c.window.used}/${c.window.limit}`;
        btn.addEventListener('click', () => {
          selectedQuotaKey = key;
          renderQuotaCard();
          ensureQuotaTick();
        }, { signal });
        return btn;
      }));
    }

    const elapsedMs = Math.max(0, Date.now() - limitWindowsClientMs);
    const fmt = formatQuotaStatusLines(t, active.window, {
      isDm: active.kind === 'dm',
      splitBubbles: draft.split.enabled && (!draft.sharedAccount.enabled || draft.split.allowInSharedAccount),
      nowMs: Date.now(),
      elapsedMs,
    });
    const pct = active.window.limit > 0
      ? Math.min(100, Math.round((active.window.used / active.window.limit) * 100))
      : 100;
    quotaBarTrack.setAttribute('aria-valuemax', String(Math.max(1, active.window.limit)));
    quotaBarTrack.setAttribute('aria-valuenow', String(active.window.used));
    quotaBarFill.style.width = `${pct}%`;
    quotaCard.dataset.tone = fmt.tone;
    quotaHeaderText.textContent = fmt.header;
    quotaLinesEl.replaceChildren(...fmt.lines.map(line => ui.h('p', 'un-qqm-quota-line', line)));
    quotaNotesEl.hidden = !fmt.notes.length;
    quotaNotesEl.replaceChildren(...fmt.notes.map(note => ui.h('p', 'un-qqm-desc', note)));
  }

  async function refreshLimitWindows() {
    if (quotaRefreshing || signal.aborted) return;
    quotaRefreshing = true;
    try {
      const next = await ctx.invoke<LimitWindowsSnapshot>('limitWindows', []);
      if (signal.aborted) return;
      limitWindows = next;
      limitWindowsClientMs = Date.now();
      renderQuotaCard();
      ensureQuotaTick();
    } catch {
      /* retain previous snapshot on transient failure */
    } finally {
      quotaRefreshing = false;
    }
  }

  function ensureQuotaTick() {
    if (quotaTickTimer || signal.aborted) return;
    if (!(limitsSheet.el as HTMLDetailsElement).open) return;
    const active = limitWindows.channels.find(c => `${c.kind}:${c.id}` === selectedQuotaKey) ?? limitWindows.channels[0];
    const hasCountdown = !!active && active.window.nextRecoverMs !== null && active.window.attempted > 0;
    if (!hasCountdown && !snap.online) return;
    quotaTickTimer = true;
    ctx.timeout(() => {
      quotaTickTimer = false;
      if (signal.aborted || !(limitsSheet.el as HTMLDetailsElement).open) return;
      quotaPollTicks++;
      const cur = limitWindows.channels.find(c => `${c.kind}:${c.id}` === selectedQuotaKey) ?? limitWindows.channels[0];
      const elapsedMs = Date.now() - limitWindowsClientMs;
      const expired = !!cur && cur.window.nextRecoverMs !== null && cur.window.attempted > 0 && elapsedMs >= cur.window.nextRecoverMs;
      if (expired || (snap.online && quotaPollTicks >= 5)) {
        quotaPollTicks = 0;
        void refreshLimitWindows();
      } else {
        renderQuotaCard();
      }
      ensureQuotaTick();
    }, 1000);
  }
  limitsSheet.el.addEventListener('toggle', () => {
    if ((limitsSheet.el as HTMLDetailsElement).open) {
      quotaPollTicks = 0;
      void refreshLimitWindows();
    }
  }, { signal });

  function hydrateControlsFromDraft(keepInput = false) {
    const setNumber = (input: HTMLInputElement, value: number) => {
      if (!keepInput || input.validity.valid) input.value = String(value);
    };
    wakeWordsEditor.setValues(splitTokenInput(draft.wakeWords), keepInput);
    wakeOnReplyCb.setChecked(draft.wakeOnReply);
    wakeOnOwnerCb.setChecked(draft.sharedAccount.wakeOnOwner);
    ignoreEditor.setValues(splitIdInput(draft.ignoreUsers), keepInput);
    proactiveEnabledCb.setChecked(draft.proactive.enabled);
    proactiveModeSeg.setValue(draft.proactive.filterMode);
    proactiveAllowUnlistedCb.setChecked(draft.proactive.allowUnlisted);
    hydrateLimitInputs(keepInput);
    renderGroupOverrides();

    ambEnabledCb.setChecked(draft.ambient.enabled);
    ambKwEditor.setValues(splitTokenInput(draft.ambient.keywords), keepInput);
    hydrateThresholds(keepInput);

    mediaCb.setChecked(draft.media.enabled);
    backfillCb.setChecked(draft.backfill);
    splitEnabledCb.setChecked(draft.split.enabled);
    splitAllowSharedCb.setChecked(draft.split.allowInSharedAccount);
    splitPaceSeg.setValue(draft.split.pace);
    setNumber(splitMaxPartsInput, draft.split.maxParts);
    setNumber(splitMaxTotalSecInput, draft.split.maxTotalSec);
    setNumber(maxLinesInput, draft.scene.maxLines);
    setNumber(maxTokensInput, draft.scene.maxTokens);
    setNumber(maxAgeInput, draft.scene.maxAgeHours);
    stdDeliverySeg.setValue(draft.scene.standardMode === 'compact' ? 'compact' : 'incremental');
    sharedCb.setChecked(draft.sharedAccount.enabled);
    sharedLabelInput.value = draft.sharedAccount.label;

    archEnabledCb.setChecked(draft.archive.enabled);
    setNumber(archDaysInput, draft.archive.retentionDays);
    digestEnabledCb.setChecked(draft.digest.enabled);
    setNumber(digestBatchInput, draft.digest.batchMessages);
    setNumber(digestIntervalInput, draft.digest.intervalMin);
    setNumber(digestMaxDayInput, draft.digest.maxPerDay);
    setNumber(digestMaxGlobalDayInput, draft.digest.maxGlobalPerDay);

    sigEnabledCb.setChecked(draft.signature.enabled);
    sigDmCb.setChecked(draft.signature.applyToDm);
    sigPosSeg.setValue(draft.signature.position);
    sigModeSeg.setValue(draft.signature.mode);
    sigSepSeg.setValue(draft.signature.separator);
    sigTextInput.value = draft.signature.text;
    sigRemoteInput.value = draft.signature.remoteUrl;

    pokeModeSeg.setValue(draft.poke.mode);
    pokeFixedInput.value = draft.poke.fixedReplies;
    pokeLlmInput.value = draft.poke.llmPrompt;
    pokeIncludeCtxCb.setChecked(draft.poke.includeContext);
    pokeAllowDmCb.setChecked(draft.poke.allowDm);
    setNumber(pokeCooldownInput, draft.poke.cooldownSec);

    welcomeModeSeg.setValue(draft.welcome.mode);
    welcomeGroupsInput.value = draft.welcome.groups;
    welcomeFixedInput.value = draft.welcome.fixedReplies;
    welcomeLlmInput.value = draft.welcome.llmPrompt;
    welcomeIncludeCtxCb.setChecked(draft.welcome.includeContext);
    welcomeMentionCb.setChecked(draft.welcome.mentionNewMember);
    setNumber(welcomeCooldownInput, draft.welcome.cooldownSec);
  }

  function renderPeerRules() {
    if (!draft.sharedBotPeers.length) {
      peerListEl.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningPeerEmpty));
      return;
    }
    peerListEl.replaceChildren(...draft.sharedBotPeers.map((rule, idx) => {
      const row = ui.h('div', 'un-qqm-peer-row');
      const info = ui.h('div', 'un-qqm-peer-info');
      info.append(ui.h('span', 'mono un-qqm-peer-id', rule.userId));
      if (rule.botName) info.append(ui.pill(rule.botName, 'plain'));
      for (const m of rule.markers) info.append(ui.h('span', 'un-qqm-peer-marker', m));
      if (rule.matchActionPrefix) info.append(ui.h('span', 'un-qqm-peer-marker', t.tuningPeerActionPrefix));
      const rm = qqmBtn(ctx, t.tuningPeerRemove, 'nori-ink-cross', {
        size: 'sm',
        iconOnly: true,
        onClick: () => {
          draft.sharedBotPeers.splice(idx, 1);
          syncUi();
        },
      });
      row.append(info, rm);
      return row;
    }));
  }

  function computeDiff() {
    const qqmote: Record<string, ConfigValue> = {};
    const proactive: Record<string, ConfigValue> = {};
    const limits: Record<string, ConfigValue> = {};
    const split: Record<string, ConfigValue> = {};
    const ambient: Record<string, ConfigValue> = {};
    const archive: Record<string, ConfigValue> = {};
    const signature: Record<string, ConfigValue> = {};
    const notices: Record<string, ConfigValue> = {};
    let hasHot = false;
    const cold = coldFields.filter(field => field.read(draft) !== field.read(baseline));
    const hasCold = cold.length > 0;

    for (const k of LIMIT_KEYS) {
      if (draft.limits[k] !== baseline.limits[k]) {
        limits[`worlds.qqmote.limits.${k}`] = draft.limits[k];
        hasHot = true;
      }
    }
    if (draft.limits.muteOnConflict !== baseline.limits.muteOnConflict) {
      limits['worlds.qqmote.limits.muteOnConflict'] = draft.limits.muteOnConflict;
      hasHot = true;
    }
    if (draft.limits.pauseAfterError !== baseline.limits.pauseAfterError) {
      limits['worlds.qqmote.limits.pauseAfterError'] = draft.limits.pauseAfterError;
      hasHot = true;
    }
    const glNew = serializeGroupLimits(draft.groupLimits);
    const glOld = serializeGroupLimits(baseline.groupLimits);
    if (glNew !== glOld) {
      limits['worlds.qqmote.groupLimits'] = glNew;
      hasHot = true;
    }

    const wwNew = normList(draft.wakeWords);
    const wwOld = normList(baseline.wakeWords);
    if (wwNew !== wwOld) { qqmote['worlds.qqmote.wakeWords'] = wwNew; hasHot = true; }
    if (draft.wakeOnReply !== baseline.wakeOnReply) { qqmote['worlds.qqmote.wakeOnReply'] = draft.wakeOnReply; hasHot = true; }
    const igNew = normList(draft.ignoreUsers, true);
    const igOld = normList(baseline.ignoreUsers, true);
    if (igNew !== igOld) { qqmote['worlds.qqmote.ignoreUsers'] = igNew; hasHot = true; }
    const peerNew = serializePeers(draft.sharedBotPeers);
    const peerOld = serializePeers(baseline.sharedBotPeers);
    if (peerNew !== peerOld) { qqmote['worlds.qqmote.sharedBotPeers'] = peerNew; hasHot = true; }
    if (draft.backfill !== baseline.backfill) { qqmote['worlds.qqmote.backfill'] = draft.backfill; hasHot = true; }
    if (draft.media.enabled !== baseline.media.enabled) { qqmote['worlds.qqmote.media.enabled'] = draft.media.enabled; hasHot = true; }

    for (const field of cold) qqmote[`worlds.qqmote.${field.key}`] = field.read(draft);
    if ((draft.scene.standardMode ?? 'incremental') !== (baseline.scene.standardMode ?? 'incremental')) {
      qqmote['worlds.qqmote.scene.standardMode'] = draft.scene.standardMode ?? 'incremental';
      hasHot = true;
    }
    const splitKeys: Array<keyof SplitDraft> = ['enabled', 'allowInSharedAccount', 'maxParts', 'pace', 'maxTotalSec'];
    for (const k of splitKeys) {
      if (draft.split[k] !== baseline.split[k]) {
        split[`worlds.qqmote.split.${k}`] = draft.split[k];
        hasHot = true;
      }
    }
    if (draft.sharedAccount.wakeOnOwner !== baseline.sharedAccount.wakeOnOwner) {
      qqmote['worlds.qqmote.sharedAccount.wakeOnOwner'] = draft.sharedAccount.wakeOnOwner;
      hasHot = true;
    }

    const ambKeys: Array<keyof TuningConfig['ambient']> = [
      'enabled', 'hours', 'cooldownMin', 'maxPerDay', 'minSpeakers', 'minMessages',
      'fallbackChance', 'ownerQuietSec', 'silentCooldownMin',
    ];
    for (const k of ambKeys) {
      if (draft.ambient[k] !== baseline.ambient[k]) {
        ambient[`worlds.qqmote.ambient.${k}`] = draft.ambient[k];
        hasHot = true;
      }
    }
    const agNew = normList(draft.ambient.groups, true);
    const agOld = normList(baseline.ambient.groups, true);
    if (agNew !== agOld) { ambient['worlds.qqmote.ambient.groups'] = agNew; hasHot = true; }
    const akNew = normList(draft.ambient.keywords);
    const akOld = normList(baseline.ambient.keywords);
    if (akNew !== akOld) { ambient['worlds.qqmote.ambient.keywords'] = akNew; hasHot = true; }

    if (draft.archive.enabled !== baseline.archive.enabled) {
      archive['worlds.qqmote.archive.enabled'] = draft.archive.enabled;
      hasHot = true;
    }
    if (draft.archive.retentionDays !== baseline.archive.retentionDays) {
      archive['worlds.qqmote.archive.retentionDays'] = draft.archive.retentionDays;
      hasHot = true;
    }
    if (draft.digest.enabled !== baseline.digest.enabled) {
      archive['worlds.qqmote.digest.enabled'] = draft.digest.enabled;
      hasHot = true;
    }
    const dgNew = normList(draft.digest.groups, true);
    const dgOld = normList(baseline.digest.groups, true);
    if (dgNew !== dgOld) { archive['worlds.qqmote.digest.groups'] = dgNew; hasHot = true; }
    if (draft.digest.batchMessages !== baseline.digest.batchMessages) {
      archive['worlds.qqmote.digest.batchMessages'] = draft.digest.batchMessages;
      hasHot = true;
    }
    if (draft.digest.intervalMin !== baseline.digest.intervalMin) {
      archive['worlds.qqmote.digest.intervalMin'] = draft.digest.intervalMin;
      hasHot = true;
    }
    if (draft.digest.maxPerDay !== baseline.digest.maxPerDay) {
      archive['worlds.qqmote.digest.maxPerDay'] = draft.digest.maxPerDay;
      hasHot = true;
    }
    if (draft.digest.maxGlobalPerDay !== baseline.digest.maxGlobalPerDay) {
      archive['worlds.qqmote.digest.maxGlobalPerDay'] = draft.digest.maxGlobalPerDay;
      hasHot = true;
    }

    if (draft.signature.enabled !== baseline.signature.enabled) {
      signature['worlds.qqmote.signature.enabled'] = draft.signature.enabled;
      hasHot = true;
    }
    if (draft.signature.position !== baseline.signature.position) {
      signature['worlds.qqmote.signature.position'] = draft.signature.position;
      hasHot = true;
    }
    if (draft.signature.mode !== baseline.signature.mode) {
      signature['worlds.qqmote.signature.mode'] = draft.signature.mode;
      hasHot = true;
    }
    if (draft.signature.text !== baseline.signature.text) {
      signature['worlds.qqmote.signature.text'] = draft.signature.text;
      hasHot = true;
    }
    if (draft.signature.separator !== baseline.signature.separator) {
      signature['worlds.qqmote.signature.separator'] = draft.signature.separator;
      hasHot = true;
    }
    if (draft.signature.applyToDm !== baseline.signature.applyToDm) {
      signature['worlds.qqmote.signature.applyToDm'] = draft.signature.applyToDm;
      hasHot = true;
    }
    if (draft.signature.remoteUrl.trim() !== baseline.signature.remoteUrl.trim()) {
      signature['worlds.qqmote.signature.remoteUrl'] = draft.signature.remoteUrl.trim();
      hasHot = true;
    }

    const pokeKeys: Array<keyof PokeDraft> = ['mode', 'fixedReplies', 'llmPrompt', 'includeContext', 'allowDm', 'cooldownSec'];
    for (const k of pokeKeys) {
      if (draft.poke[k] !== baseline.poke[k]) {
        notices[`worlds.qqmote.poke.${k}`] = draft.poke[k];
        hasHot = true;
      }
    }
    const welcomeKeys: Array<keyof WelcomeDraft> = ['mode', 'fixedReplies', 'llmPrompt', 'includeContext', 'mentionNewMember', 'cooldownSec'];
    for (const k of welcomeKeys) {
      if (draft.welcome[k] !== baseline.welcome[k]) {
        notices[`worlds.qqmote.welcome.${k}`] = draft.welcome[k];
        hasHot = true;
      }
    }
    const wgNew = normList(draft.welcome.groups, true);
    const wgOld = normList(baseline.welcome.groups, true);
    if (wgNew !== wgOld) { notices['worlds.qqmote.welcome.groups'] = wgNew; hasHot = true; }

    if (draft.proactive.enabled !== baseline.proactive.enabled) {
      proactive['worlds.qqmote.proactive.enabled'] = draft.proactive.enabled;
      hasHot = true;
    }
    if (draft.proactive.filterMode !== baseline.proactive.filterMode) {
      proactive['worlds.qqmote.proactive.filterMode'] = draft.proactive.filterMode;
      hasHot = true;
    }
    const pgNew = normList(draft.proactive.allowGroups, true);
    const pgOld = normList(baseline.proactive.allowGroups, true);
    if (pgNew !== pgOld) { proactive['worlds.qqmote.proactive.allowGroups'] = pgNew; hasHot = true; }
    const puNew = normList(draft.proactive.allowUsers, true);
    const puOld = normList(baseline.proactive.allowUsers, true);
    if (puNew !== puOld) { proactive['worlds.qqmote.proactive.allowUsers'] = puNew; hasHot = true; }
    if (draft.proactive.allowUnlisted !== baseline.proactive.allowUnlisted) {
      proactive['worlds.qqmote.proactive.allowUnlisted'] = draft.proactive.allowUnlisted;
      hasHot = true;
    }

    const pending = wakeWordsEditor.hasPending() || ignoreEditor.hasPending() || ambKwEditor.hasPending() || peerPending();
    return { qqmote, proactive, limits, split, ambient, archive, signature, notices, cold, hasCold, dirty: hasHot || hasCold || !!numbers.invalid() || pending };
  }

  function syncUi() {
    const isStandard = snap.mode === 'standard';
    const ambUnsupported = isStandard || (snap.online && snap.ambientSupported === false);
    const digestUnsupported = isStandard || (snap.online && !snap.digestSupported);
    stdCompatBanner.hidden = !isStandard;
    stdDeliveryBlock.hidden = snap.mode === 'single-core';

    const wwList = splitTokenInput(draft.wakeWords);
    const igList = splitIdInput(draft.ignoreUsers);
    wakeOnOwnerCb.input.disabled = !draft.sharedAccount.enabled;
    wakeOnOwnerNeedPill.hidden = draft.sharedAccount.enabled;
    wakeSheet.note.textContent = fillTemplate(t.tuningNoteWake, { words: wwList.length, ignored: igList.length,reply:draft.wakeOnReply?t.tuningOn:t.tuningOff });
    wakeAdv.note.textContent = fillTemplate(t.tuningAdvWakeNote, { ignored: igList.length, peers: draft.sharedBotPeers.length });
    renderPeerRules();

    const activeProactiveGroups = effectiveProactiveGroupSet(draft.proactive).size;
    const activeProactiveUsers = effectiveProactiveUserSet(draft.proactive).size;
    proactiveBody.classList.toggle('is-muted', !draft.proactive.enabled);
    proactiveBody.inert = !draft.proactive.enabled;
    proactiveAllowUnlistedCb.input.disabled = !draft.proactive.enabled;
    proactiveSheet.note.textContent = !draft.proactive.enabled
      ? t.tuningOff
      : fillTemplate(
        draft.proactive.allowUnlisted ? t.tuningNoteProactiveUnlisted : t.tuningNoteProactiveWhitelist,
        { groups: activeProactiveGroups, users: activeProactiveUsers },
      );
    proactiveAdv.note.textContent = draft.proactive.allowUnlisted ? t.tuningAdvProactiveOn : t.tuningAdvProactiveOff;
    renderProactiveLists();

    const activePreset: LimitPresetId = forceCustomPreset ? 'custom' : detectLimitPreset(draft.limits);
    limitPresetSeg.setValue(activePreset);
    limitPresetDesc.textContent = presetDescOf(activePreset);
    const overrideIds = Object.keys(draft.groupLimits);
    limitsSheet.note.textContent = overrideIds.length
      ? fillTemplate(t.tuningNoteLimitsOverrides, { preset: presetLabelOf(activePreset), sends: draft.limits.maxSendsPer5Minutes, overrides: overrideIds.length })
      : fillTemplate(t.tuningNoteLimitsPreset, { preset: presetLabelOf(activePreset), sends: draft.limits.maxSendsPer5Minutes });
    limitsAdv.note.textContent = fillTemplate(t.groupOverrideSummary, {
      sends: draft.limits.maxSendsPer5Minutes,
      groupWakes: draft.limits.maxGroupPer10Minutes,
      person: draft.limits.maxPer180Sec,
      gap: draft.limits.minIntervalSec,
    });
    const exceedsGlobal = overrideIds.some(gid => resolveEffectiveGroupLimits(draft.limits, draft.groupLimits[gid]).maxGroupPer10Minutes > draft.limits.maxGlobalPerMinute);
    overrideGlobalHint.hidden = !exceedsGlobal;
    overrideGlobalHint.textContent = fillTemplate(t.groupOverrideGlobalCapHint, { globalMin: draft.limits.maxGlobalPerMinute });
    renderQuotaCard();

    const splitActive = draft.split.enabled && (!draft.sharedAccount.enabled || draft.split.allowInSharedAccount);
    splitAllowSharedCb.input.disabled = !draft.sharedAccount.enabled || !draft.split.enabled;
    splitAllowSharedNeedPill.hidden = draft.sharedAccount.enabled;
    splitConflictBanner.hidden = !draft.sharedAccount.enabled;
    splitSigNotice.hidden = draft.sharedAccount.enabled || !draft.signature.enabled || !draft.split.enabled;
    splitBody.classList.toggle('is-muted', !draft.split.enabled);
    const paceLabel = draft.split.pace === 'none'
      ? t.splitPaceNone
      : draft.split.pace === 'fast'
        ? t.splitPaceFast
        : draft.split.pace === 'slow'
          ? t.splitPaceSlow
          : t.splitPaceNormal;
    splitSheet.note.textContent = !draft.split.enabled
      ? t.tuningOff
      : draft.sharedAccount.enabled && !draft.split.allowInSharedAccount
        ? t.tuningNoteSplitPausedShared
        : splitActive
          ? fillTemplate(t.tuningNoteSplitOn, { maxParts: draft.split.maxParts, pace: paceLabel })
          : t.tuningOff;

    const ambGrpList = splitIdInput(draft.ambient.groups);
    const hoursText = draft.ambient.hours.trim() || t.tuningHoursAny;
    ambUnsupportedPill.hidden = !ambUnsupported;
    ambStdNote.hidden = !ambUnsupported;
    ambStdNote.textContent = isStandard ? t.tuningAmbientStandardNote : t.ambientUnavailable;
    ambControlsWrap.inert = ambUnsupported;
    ambControlsWrap.classList.toggle('un-qqm-disabled-zone', ambUnsupported);
    ambEnabledCb.input.disabled = ambUnsupported;
    ambKwEditor.setDisabled(ambUnsupported);
    for (const input of [
      ambHoursInput, ambCooldownInput, ambMaxDayInput, ambSpeakersInput,
      ambMessagesInput, ambChanceInput, ambOwnerQuietInput, ambSilentCdInput,
    ]) {
      input.disabled = ambUnsupported;
    }
    ambSheet.note.textContent = isStandard ? t.standardUnsupportedShort : !snap.online ? t.disconnected : snap.ambientSupported === false ? t.ambientUnavailable : draft.ambient.enabled
      ? fillTemplate(t.tuningNoteAmbientOn, { on: t.tuningOn, groups: ambGrpList.length, cooldown: draft.ambient.cooldownMin })
      : t.tuningOff;
    ambAdv.note.textContent = fillTemplate(t.tuningAdvAmbientNote, {
      hours: hoursText,
      cooldown: draft.ambient.cooldownMin,
      maxPerDay: draft.ambient.maxPerDay,
    });
    ambBody.classList.toggle('is-muted', !draft.ambient.enabled || ambUnsupported);
    renderAmbientGroups();

    mediaSheet.note.textContent = fillTemplate(t.tuningNoteMedia, { lines: draft.scene.maxLines, tokens: draft.scene.maxTokens, media:draft.media.enabled?t.tuningOn:t.tuningOff });
    mediaAdv.note.textContent = fillTemplate(t.tuningAdvMediaNote, {
      lines: draft.scene.maxLines,
      tokens: draft.scene.maxTokens,
      shared: draft.sharedAccount.enabled ? t.tuningOn : t.tuningOff,
    });

    const dgList = splitIdInput(draft.digest.groups);
    if (!draft.archive.enabled) {
      archSheet.note.textContent = t.tuningOff;
    } else if (digestUnsupported) {
      archSheet.note.textContent=fillTemplate(t.digestBlockedTotal,{messages:snap.archiveStats.totalMessages,reason:digestProblem()[0]});
    } else if (!draft.digest.enabled) {
      archSheet.note.textContent = fillTemplate(t.tuningNoteArchiveOnly, { messages: snap.archiveStats.totalMessages });
    } else {
      archSheet.note.textContent = fillTemplate(t.tuningNoteArchiveOn, {
        messages: snap.archiveStats.totalMessages, digests: snap.archiveStats.totalDigests, groups: dgList.length,
      });
    }
    archAdv.note.textContent = fillTemplate(t.tuningAdvArchiveNote, {
      days: draft.archive.retentionDays,
      batch: draft.digest.batchMessages,
      interval: draft.digest.intervalMin,
    });
    digestUnsupportedPill.hidden = !digestUnsupported;
    digestUnsupportedNote.hidden = !digestUnsupported;
    digestUnsupportedPill.textContent=digestProblem()[0];
    digestUnsupportedNote.textContent=digestProblem()[1];
    digestEnabledCb.input.disabled = digestUnsupported;
    digestGroupsBlock.inert = digestUnsupported;
    digestGroupsBlock.classList.toggle('un-qqm-disabled-zone', digestUnsupported);
    for (const input of [digestBatchInput, digestIntervalInput, digestMaxDayInput, digestMaxGlobalDayInput]) {
      input.disabled = digestUnsupported;
    }
    archDaysInput.disabled = false;
    digestBody.classList.toggle('is-muted', !draft.archive.enabled);
    renderDigestGroups();

    // 机械签名实时发出效果预览（仅开启时展示）
    sigTextInput.placeholder = draft.signature.mode === 'random'
      ? t.tuningSigPlaceholderRandom
      : draft.signature.mode === 'template'
        ? t.tuningSigPlaceholderTemplate
        : t.tuningSigPlaceholderStatic;
    sigTemplateHelp.hidden = draft.signature.mode !== 'template';
    const posLabel = draft.signature.position === 'prefix' ? t.tuningSigPosPrefix : t.tuningSigPosSuffix;
    const modeLabel = draft.signature.mode === 'random'
      ? t.tuningSigModeRandom
      : draft.signature.mode === 'template' ? t.tuningSigModeTemplate : t.tuningSigModeStatic;
    const sepLabel = draft.signature.separator === 'space'
      ? t.tuningSigSepSpace
      : draft.signature.separator === 'newline' ? t.tuningSigSepNewline : t.tuningSigSepNone;
    sigPreview.hidden = !draft.signature.enabled;
    if (!draft.signature.enabled) {
      sigSheet.note.textContent = t.tuningOff;
    } else {
      const sample = previewSignatureText(draft.signature, t.tuningSigPreviewSampleBody, t.tuningSigRemoteTag, snap.timezone);
      sigPreview.textContent = fillTemplate(t.tuningSigPreviewSample, { sample });
      sigSheet.note.textContent = fillTemplate(t.tuningNoteSigOn, { pos: posLabel, mode: modeLabel });
    }
    sigAdv.note.textContent = fillTemplate(t.tuningAdvSignatureNote, { mode: modeLabel, sep: sepLabel });
    sigBody.classList.toggle('is-muted', !draft.signature.enabled);

    const nModeLabel = (m: 'off' | 'fixed' | 'llm') =>
      m === 'fixed' ? t.noticeModeFixed : m === 'llm' ? t.noticeModeLlm : t.noticeModeOff;
    const pokeOff = draft.poke.mode === 'off';
    pokeDetails.hidden = pokeOff;
    pokeFixedBox.hidden = draft.poke.mode !== 'fixed';
    pokeLlmBox.hidden = draft.poke.mode !== 'llm';
    pokeAllowDmRow.hidden = pokeOff;
    pokeIncludeCtxRow.hidden = draft.poke.mode !== 'llm';
    const welcomeOff = draft.welcome.mode === 'off';
    welcomeDetails.hidden = welcomeOff;
    welcomeGroupsBox.hidden = welcomeOff;
    welcomeFixedBox.hidden = draft.welcome.mode !== 'fixed';
    welcomeLlmBox.hidden = draft.welcome.mode !== 'llm';
    welcomeMentionRow.hidden = welcomeOff;
    welcomeIncludeCtxRow.hidden = draft.welcome.mode !== 'llm';
    noticesSheet.note.textContent = pokeOff && welcomeOff
      ? t.tuningNoteNoticesOff
      : fillTemplate(t.tuningNoteNotices, { poke: nModeLabel(draft.poke.mode), welcome: nModeLabel(draft.welcome.mode) });

    const diff = computeDiff();
    const general=Object.keys(diff.qqmote);
    const mediaField=(key:string)=>/\.(scene|media)\.|\.backfill$|\.sharedAccount\.(enabled|label)$/.test(key);
    const mark=(sheet:WebUiSheet,changed:boolean)=>{
      if(changed)sheet.note.textContent=`${t.pending} · ${sheet.note.textContent}`;
    };
    mark(limitsSheet,!!Object.keys(diff.limits).length);
    mark(proactiveSheet,!!Object.keys(diff.proactive).length);
    mark(splitSheet,!!Object.keys(diff.split).length);
    mark(archSheet,!!Object.keys(diff.archive).length);
    mark(ambSheet,!!Object.keys(diff.ambient).length||ambKwEditor.hasPending());
    mark(sigSheet,!!Object.keys(diff.signature).length);
    mark(noticesSheet,!!Object.keys(diff.notices).length);
    mark(wakeSheet,general.some(k=>!mediaField(k))||wakeWordsEditor.hasPending()||ignoreEditor.hasPending()||peerPending());
    mark(mediaSheet,general.some(mediaField));
    const { dirty, hasCold } = diff;
    const needsRestart = (hasCold || pendingRestart.size > 0) && snap.enabled;
    saveBar.classList.toggle('is-dirty', dirty);
    saveBar.classList.toggle('is-pending', needsRestart);
    presetQuiet.disabled = presetDaily.disabled = presetTest.disabled = saving || isStandard;
    presetRow.classList.toggle('un-qqm-disabled-zone', isStandard);
    presetRow.title = isStandard ? t.tuningAmbientStandardNote : '';
    discardBtn.hidden = !dirty;
    saveOnlyBtn.hidden = !(dirty && needsRestart);
    savePrimaryBtn.disabled = saving || (!dirty && !needsRestart);
    saveOnlyBtn.disabled = saving || !dirty;
    discardBtn.disabled = saving;

    const primaryLabel = savePrimaryBtn.querySelector('span');
    if (primaryLabel) {
      primaryLabel.textContent = needsRestart
        ? dirty ? t.tuningSaveRestart : t.tuningRestartOnly
        : hasCold
          ? t.tuningSaveOnly
          : t.tuningSaveHot;
    }

    const status: string[] = [];
    if(peerPending())status.push(t.peerPending);
    if (readbackFailed) status.push(t.tuningReadbackFailed);
    if (parseActiveHours(draft.ambient.hours) === undefined) status.push(t.tuningBadHours);
    if (pendingRestart.size) status.push(fillTemplate(t.tuningPendingRestart, { fields: [...pendingRestart].join(' / ') }));
    if (dirty) {
      if (saveReport) status.push(saveReport);
      const remaining = groups.filter(g => Object.keys(diff[g.key]).length).map(g => g.label);
      status.push(saveReport && remaining.length
        ? fillTemplate(t.tuningRemaining, { groups: remaining.join(' / ') })
        : hasCold ? t.tuningDirtyCold : t.tuningDirtyHot);
    }
    saveStatus.textContent = status.join(' · ') || t.tuningClean;
  }

  function validateDraft(): string | null {
    if(peerPending()){revealInput(peerQqInput);return t.peerPending;}
    const inRange = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max;
    if (parseActiveHours(draft.ambient.hours) === undefined) {
      revealInput(ambHoursInput);
      return t.tuningBadHours;
    }
    if (!inRange(draft.ambient.cooldownMin, 5, 720)
        || !inRange(draft.ambient.maxPerDay, 1, 50)
        || !inRange(draft.ambient.minSpeakers, 2, 10)
        || !inRange(draft.ambient.minMessages, 3, 30)
        || !inRange(draft.ambient.fallbackChance, 0, 100)
        || !inRange(draft.ambient.ownerQuietSec, 0, 3600)
        || !inRange(draft.ambient.silentCooldownMin, 1, 120)
        || !inRange(draft.scene.maxLines, 10, 100)
        || !inRange(draft.scene.maxTokens, 800, 12000)
        || !inRange(draft.scene.maxAgeHours, 1, 24)
        || !inRange(draft.archive.retentionDays, 1, 14)
        || !inRange(draft.digest.batchMessages, 30, 300)
        || !inRange(draft.digest.intervalMin, 30, 720)
        || !inRange(draft.digest.maxPerDay, 1, 24)
        || !inRange(draft.digest.maxGlobalPerDay, 1, 100)) {
      return t.tuningBadRange;
    }
    for (const id of splitIdInput(draft.ignoreUsers)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    for (const id of splitIdInput(draft.proactive.allowGroups)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    for (const id of splitIdInput(draft.proactive.allowUsers)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    if (!inRange(draft.poke.cooldownSec, 0, 600) || !inRange(draft.welcome.cooldownSec, 0, 600)
        || !inRange(draft.split.maxParts, 2, 6) || !inRange(draft.split.maxTotalSec, 0, 30)) {
      return t.tuningBadRange;
    }
    for (const id of splitIdInput(draft.welcome.groups)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    for (const k of LIMIT_KEYS) {
      const [, min, max] = LIMIT_RANGES[k];
      if (!inRange(draft.limits[k], min, max)) return t.tuningBadRange;
    }
    if (draft.limits.backoffMaxSec < draft.limits.backoffBaseSec) {
      revealInput(limitInputs.backoffMaxSec);
      return t.tuningBadBackoffOrder;
    }
    for (const [gid, entry] of Object.entries(draft.groupLimits)) {
      if (!isValidQqId(gid)) return t.tuningBadQq;
      if (entry.preset === 'custom') {
        for (const k of GROUP_OVERRIDE_NUM_KEYS) {
          const v = entry[k];
          const [, min, max] = LIMIT_RANGES[k];
          if (v !== undefined && !inRange(v, min, max)) return t.tuningBadRange;
        }
      }
    }
    if (draft.signature.remoteUrl.trim() && !isAllowedRemoteUrl(draft.signature.remoteUrl)) {
      return t.tuningSigBadUrl;
    }
    return null;
  }

  async function submitSave(withRestart: boolean) {
    if (saving || signal.aborted || !numbers.validate()) return;
    if (!wakeWordsEditor.commitPending() || !ignoreEditor.commitPending() || !ambKwEditor.commitPending()) return;
    const err = validateDraft();
    if (err) {
      ui.toast(err, 'bad');
      return;
    }
    const diff = computeDiff();
    if (!diff.dirty && !(pendingRestart.size && withRestart)) return;

    const submitted = cloneCfg(draft);
    const confirmed: string[] = [];
    saveReport = '';
    saving = true;
    const lock = ui.disable(savePrimaryBtn, saveOnlyBtn, discardBtn, reloadBtn, presetQuiet, presetDaily, presetTest);
    try {
      for (const { key, id, label } of groups) {
        if (!Object.keys(diff[key]).length) continue;
        await ctx.setConfig(id, diff[key]);
        if (signal.aborted) return;
        confirmed.push(label);
        // 每个配置组独立提交。即使后续写入或回读失败，撤销也只能回到已确认的值。
        if (key === 'qqmote') {
          const { proactive, limits, groupLimits, split, ambient, archive, digest, signature, poke, welcome } = baseline;
          baseline = { ...submitted, proactive, limits, groupLimits, split, ambient, archive, digest, signature, poke, welcome };
          for (const field of diff.cold) pendingRestart.add(field.label);
        } else if (key === 'proactive') {
          baseline = { ...baseline, proactive: { ...submitted.proactive } };
        } else if (key === 'limits') {
          baseline = { ...baseline, limits: cloneLimits(submitted.limits), groupLimits: cloneGroupLimits(submitted.groupLimits) };
        } else if (key === 'split') {
          baseline = { ...baseline, split: { ...submitted.split } };
        } else if (key === 'archive') {
          baseline = { ...baseline, archive: submitted.archive, digest: submitted.digest };
        } else if (key === 'notices') {
          baseline = { ...baseline, poke: submitted.poke, welcome: submitted.welcome };
        } else {
          baseline = { ...baseline, [key]: submitted[key] };
        }
      }
      if (withRestart && snap.enabled && pendingRestart.size) {
        const result = await ctx.invoke<{ restarted: boolean }>('restart', []);
        if (signal.aborted) return;
        if (!result.restarted) throw Error(t.tuningSavedOnly);
        pendingRestart.clear();
        await ctx.refresh();
        if (signal.aborted) return;
        ui.toast(t.tuningRestarted);
      } else {
        ui.toast(pendingRestart.size ? t.tuningSavedOnly : t.tuningSavedHot);
      }
    } catch (e) {
      if (signal.aborted) return;
      saveReport = confirmed.length
        ? fillTemplate(t.tuningConfirmed, { groups: confirmed.join(' / ') })
        : t.tuningWriteFailed;
      ui.toast(e instanceof Error ? e.message : t.tuningWriteFailed, 'bad');
    } finally {
      if (!signal.aborted) await readSnapshot(confirmed.length ? undefined : submitted);
      saving = false;
      lock.dispose();
      if (!signal.aborted) syncUi();
    }
  }

  async function reloadSnapshot() {
    if (saving || signal.aborted) return;
    if (computeDiff().dirty) {
      ui.toast(t.tuningReloadDirty, 'bad');
      return;
    }
    saving = true;
    const lock = ui.disable(reloadBtn, presetQuiet, presetDaily, presetTest);
    try {
      await readSnapshot();
    } finally {
      saving = false;
      lock.dispose();
      if (!signal.aborted) syncUi();
    }
  }

  async function readSnapshot(unconfirmed?: TuningConfig) {
    try {
      const next = await ctx.invoke<TuningSnapshot>('load', []);
      if (signal.aborted) return;
      const diff = computeDiff();
      const edits = new Set(groups.flatMap(g => Object.keys(diff[g.key])));
      if (unconfirmed) {
        for (const field of coldFields) {
          if (field.read(baseline) !== field.read(unconfirmed) && field.read(next.cfg) === field.read(unconfirmed)) {
            pendingRestart.add(field.label);
          }
        }
      }
      snap = next;
      if (next.limitWindows) {
        limitWindows = next.limitWindows;
        limitWindowsClientMs = Date.now();
      }
      digestUnknown=false;
      digestingGroup = next.digestingGroup ?? '';
      baseline = cloneCfg(next.cfg);
      readbackFailed = false;
      const merged = cloneCfg(baseline);
      overlayEdits(merged, draft, edits);
      draft = merged;
      hydrateControlsFromDraft(true);
      if (digestingGroup) ensureDigestPoll();
    } catch {
      readbackFailed = true;
      if (!signal.aborted) ui.toast(t.tuningReadbackFailed, 'bad');
    }
  }

  ctx.guardLeave(() => (saving || computeDiff().dirty ? t.tuningLeaveGuard : null));
  renderGroupOverrides();
  syncUi();
  ensureQuotaTick();
  if (digestingGroup) ensureDigestPoll();
}
