import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import type zh from '../src/locales/zh.json';
import type { MonitorDetail, SceneLine, Summary } from '../src/monitor.ts';
import { svgIcon } from './icons.ts';
import {
  createFriendPicker, disclosure, fillTemplate, formatMs, isValidQqId, panelDrawer, qqmBtn, replaceChoices,
  type FriendItem, tintChannel, rememberReadingPosition,
} from './shared.ts';

interface GroupsPage {
  t: typeof zh;
  revision: string;
  selected: string[];
  listening: string[];
  groups?: { id: string; name: string }[] | null;
}

export interface ChannelItem {
  id: string;
  name: string;
  group: string;
  scope: string;
  listening: boolean;
  ambientOn: boolean;
  kind: 'group' | 'dm';
  lastWake?: Pick<Summary,'ts'|'state'|'timedOut'>;
}

type MonitorRow = Summary & { result: number };

interface ConnectionInfo {
  state: 'online' | 'loading' | 'error' | 'offline';
  enabled: boolean;
  online: boolean;
  disconnected: boolean;
  reconnecting: boolean;
  authMismatch: boolean;
  reconnectAttempt: number;
  wsUrl: string;
  expectedSelfId: string;
  account: string;
  hasToken: boolean;
  lastError?: string;
  mode: 'single-core' | 'standard' | 'offline';
  requested?:string;
  delivery?:string;
  enhancements?:string[];
  maxSlots: number;
  digestSupported: boolean;
  listeningGroups: number;
  dmCount: number;
}

interface ChannelsOverview {
  t: typeof zh;
  hasMonitor: boolean;
  online: boolean;
  enabled: boolean;
  connection: ConnectionInfo;
  groupsPage: GroupsPage;
  channels: ChannelItem[];
  stats: { running: number; waiting: number; buffered: number; listening: number };
  dm: { enabled: boolean; allowUsers: string[]; maxPer10Minutes: number; friends: FriendItem[] | null };
  ambient: { enabled: boolean; groups: string[] };
}

interface FeedPage {
  rows: MonitorRow[];
  next: number | null;
  stats: { running: number; waiting: number; buffered: number; listening: number };
  channels: ChannelItem[];
}

export async function mountChannels(ctx: WebUiPanelContext) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let overview = await ctx.invoke<ChannelsOverview>('overview', []);
  if (signal.aborted) return;
  const { t } = overview;

  let groupsPage = overview.groupsPage;
  let channels = overview.channels;
  let connInfo = overview.connection;
  let dmState = {
    enabled: overview.dm.enabled,
    allowUsers: [...overview.dm.allowUsers],
    maxPer10Minutes: overview.dm.maxPer10Minutes ?? 12,
    friends: overview.dm.friends,
  };
  const hasMonitor = overview.hasMonitor;
  let ambientSaved = new Set(overview.ambient.groups);
  const ambientPending = new Map<string, boolean>();
  let ambientWriting = new Map<string, boolean>();
  let ambientEpoch = 0;
  let ambientUnknown = false;
  let syncAmbientButtons: (() => void) | undefined;
  let managerDirty: (() => boolean) | undefined;
  ctx.guardLeave(() => {
    if (ambientWriting.size || ambientPending.size) return t.channelsAmbientPending;
    return managerDirty?.() || tokenInput.value.trim()!=='' || wsUrlInput.value.trim()!==connInfo.wsUrl || selfIdInput.value.trim()!==connInfo.expectedSelfId || chatModeSelect.value!==(connInfo.requested||'') ? t.channelsLeaveGuard : null;
  });
  let stats = overview.stats;

  // 默认记住上次选中的通道，首次打开看「全部通道」。
  const savedScope = ctx.memo.get<string>('scope', '');
  let selectedScope = savedScope && channels.some(c => c.scope === savedScope) ? savedScope : '';
  let kindFilter: 'all' | 'group' | 'dm' = 'all';
  let modeFilter: '' | 'group' | 'ambient' | 'dm' = '';
  let railQuery = '';

  let feedRows: MonitorRow[] = [];
  let nextCursor: number | null = null;
  let currentBefore: number | undefined;
  let feedSerial = 0;
  let detailSerial = 0;
  let overviewSerial = 0;
  let feedLoading = false;
  let feedDirty = false;
  let feedScheduled = false;
  let activeDrawer: ReturnType<typeof ui.drawer> | undefined;

  const root = ui.h('div', 'un-qqm-root');

  // 顶部精简状态与主动作栏
  const headCard = ui.h('section', 'un-qqm-card');
  const headBar = ui.h('div', 'un-qqm-headbar');
  const titleGroup = ui.h('div', 'un-qqm-title-group');
  const titleIcon = ui.h('span', 'un-qqm-title-icon');
  titleIcon.append(svgIcon(doc, 'nori-chats', 16, 'un-qqm-icon'));
  const titleEl = ui.h('h3', 'un-qqm-title', t.channelsTitle);
  const statRow = ui.h('div', 'un-qqm-stat-row');
  statRow.setAttribute('role', 'status');
  titleGroup.append(titleIcon, titleEl, statRow);

  const headActions = ui.h('div', 'un-qqm-actions');
  const manageBtn = qqmBtn(ctx, t.channelsManage, 'nori-bloom-gear', {
    variant: 'primary',
    size: 'sm',
    onClick: () => { openManageDrawer(); },
  });
  const refreshBtn = qqmBtn(ctx, t.refreshLog, 'nori-petal-refresh', {
    size: 'sm',
    iconOnly: true,
    onClick: () => { void refreshAll(); },
  });
  headActions.append(manageBtn, refreshBtn);
  headBar.append(titleGroup, headActions);
  headCard.append(headBar);
  root.append(headCard);

  // 可收起的 OneBot 连接与状态面板（基于宿主原生 ui.foldSheet + ui.statgrid）
  const connSheet = ui.foldSheet('onebot-conn', {
    title: t.connPanelTitle,
    defaultOpen: !connInfo.online,
  });
  const connHeading = connSheet.el.querySelector('summary > h3');
  if (connHeading) connHeading.prepend(svgIcon(doc, 'nori-bell', 15, 'un-qqm-icon'));
  const connStatHost = ui.h('div');
  const connFormGrid = ui.h('div', 'un-qqm-form-grid-2');
  const wsUrlInput = ui.input({
    value: connInfo.wsUrl,
    cls: 'mono',
    placeholder: 'ws://127.0.0.1:3001/onebot/v11/ws',
  });
  const selfIdInput = ui.input({
    value: connInfo.expectedSelfId,
    cls: 'mono',
    placeholder: t.accountHint,
  });
  const tokenInput = ui.input({
    type: 'password',
    value: '',
    cls: 'mono',
    placeholder: connInfo.hasToken ? t.connTokenSavedPlaceholder : t.connTokenEmptyPlaceholder,
  });
  tokenInput.autocomplete = 'new-password';
  const chatModeSelect = ui.select({});
  const modeOpts: Array<{ value: string; label: string }> = [
    { value: 'auto', label: t.connChatModeAuto },
    { value: 'standard', label: t.connChatModeStandard },
    { value: 'isolated', label: t.connChatModeIsolated },
  ];
  if (connInfo.requested === '') {
    modeOpts.push({ value: '', label: t.safeNegotiation });
  } else if (connInfo.requested === 'legacy') {
    modeOpts.push({ value: 'legacy', label: 'legacy' });
  }
  for (const opt of modeOpts) {
    const el = doc.createElement('option');
    el.value = opt.value;
    el.textContent = opt.label;
    chatModeSelect.append(el);
  }
  chatModeSelect.value = connInfo.requested ?? 'auto';
  const wsField = ui.h('label', 'un-qqm-field-box');
  wsField.append(ui.h('span', 'un-qqm-field-label', t.connection), wsUrlInput);
  const tokenField = ui.h('label', 'un-qqm-field-box');
  tokenField.append(ui.h('span', 'un-qqm-field-label', t.connTokenLabel), tokenInput);
  const selfField = ui.h('label', 'un-qqm-field-box');
  selfField.append(ui.h('span', 'un-qqm-field-label', t.account), selfIdInput);
  const chatModeField = ui.h('label', 'un-qqm-field-box');
  chatModeField.append(ui.h('span', 'un-qqm-field-label', t.connChatModeLabel), chatModeSelect);
  connFormGrid.append(wsField, tokenField, selfField, chatModeField);

  const connActionBar = ui.h('div', 'un-qqm-conn-actions');
  const connMsg = ui.msgline();
  const connBtns = ui.h('div', 'un-qqm-actions');
  const clearTokenBtn = qqmBtn(ctx, t.connTokenClear, 'nori-ink-cross', {
    size: 'sm',
    onClick: () => { void runClearToken(); },
  });
  const testConnBtn = qqmBtn(ctx, t.connTest, 'nori-star-lens', {
    size: 'sm',
    onClick: () => { void runTestConnection(); },
  });
  const saveConnBtn = qqmBtn(ctx, connInfo.enabled ? t.connSaveReconnect : t.connSaveEnable, 'nori-bloom-check', {
    variant: 'primary',
    size: 'sm',
    onClick: () => { void saveAndReconnect(); },
  });
  const reconnectBtn = qqmBtn(ctx, t.connReconnect, 'nori-petal-refresh', {
    size: 'sm',
    onClick: () => { void runReconnectOnly(); },
  });
  connBtns.append(clearTokenBtn, testConnBtn, reconnectBtn, saveConnBtn);
  connActionBar.append(connMsg, connBtns);
  const connDisabledNote = ui.h('p', 'un-qqm-desc', t.connDisabledHint);
  connSheet.body.append(connStatHost, connFormGrid, connActionBar, connDisabledNote);
  root.append(connSheet.el);

  function connStatusText(c: ConnectionInfo): string {
    if (c.authMismatch) return t.connAuthMismatch;
    if (c.reconnecting || (c.disconnected && c.enabled)) {
      return fillTemplate(t.connReconnecting, { n: Math.max(1, c.reconnectAttempt) });
    }
    if (c.online) return t.connOnline;
    if (c.state === 'loading') return t.connLoading;
    return t.connOffline;
  }

  function connModeText(c: ConnectionInfo): string {
    if (c.mode === 'single-core') return fillTemplate(t.connModeSingle, { slots: c.maxSlots || 1 });
    if (c.mode === 'standard') return t.connModeStandard;
    return t.connModeOffline;
  }

  function renderConnPanel(syncInputs = false) {
    const statusLabel = connStatusText(connInfo);
    const modeLabel = connModeText(connInfo);
    const accLabel = connInfo.account || connInfo.expectedSelfId || t.connNotLoggedIn;
    connSheet.note.textContent = connInfo.online
      ? `${statusLabel} · QQ ${accLabel} · ${modeLabel}`
      : `${statusLabel}${connInfo.wsUrl ? ` · ${connInfo.wsUrl}` : ''}`;
    connSheet.note.classList.toggle('bad', !connInfo.online && connInfo.enabled);

    connStatHost.replaceChildren(ui.statgrid([
      { k: t.connStateLabel, v: statusLabel, accent: connInfo.online },
      { k: t.connAccountLabel, v: accLabel },
      { k: t.connModeLabel, v: modeLabel },
      { k: t.chatMode, v: connInfo.requested||t.safeNegotiation },
      { k: t.negotiated, v: connInfo.delivery||'—' },
      { k: t.connTokenLabel, v: connInfo.hasToken ? t.connTokenSet : t.connTokenUnset },
    ]));
    connStatHost.append(ui.h('p','un-qqm-desc',[connInfo.enhancements?.join(' · '),t.botAccess].filter(Boolean).join(' — ')));

    if (syncInputs) {
      wsUrlInput.value = connInfo.wsUrl;
      selfIdInput.value = connInfo.expectedSelfId;
      const req = connInfo.requested ?? 'auto';
      if (![...chatModeSelect.options].some(o => o.value === req)) {
        const extra = doc.createElement('option');
        extra.value = req;
        extra.textContent = req || t.safeNegotiation;
        chatModeSelect.append(extra);
      }
      chatModeSelect.value = req;
    }
    tokenInput.placeholder = connInfo.hasToken ? t.connTokenSavedPlaceholder : t.connTokenEmptyPlaceholder;
    clearTokenBtn.hidden = !connInfo.hasToken;
    const saveLabel = saveConnBtn.querySelector('span');
    if (saveLabel) saveLabel.textContent = connInfo.enabled ? t.connSaveReconnect : t.connSaveEnable;
    if (!connInfo.online && connInfo.lastError) {
      connMsg.classList.add('bad');
      connMsg.textContent = connInfo.lastError;
    } else if (connInfo.online && connMsg.classList.contains('bad')) {
      connMsg.classList.remove('bad');
      connMsg.textContent = '';
    }
    reconnectBtn.disabled = !connInfo.enabled;
    connDisabledNote.hidden = connInfo.enabled;
    if (!connInfo.online && connInfo.enabled && !connSheet.el.hasAttribute('open')) {
      (connSheet.el as HTMLDetailsElement).open = true;
    }
  }

  async function runClearToken() {
    if (!connInfo.hasToken) return;
    const lock = ui.disable(clearTokenBtn, testConnBtn, saveConnBtn, reconnectBtn, tokenInput);
    try {
      await ctx.invoke('saveConnection', [{ clearToken: true }]);
      if (signal.aborted) return;
      tokenInput.value = '';
      connInfo.hasToken = false;
      ui.toast(t.connTokenCleared);
      await ctx.refresh();
      if (overview.hasMonitor) await refreshAll();
      else {
        const next = await ctx.invoke<ChannelsOverview>('overview', []);
        if (!signal.aborted) {
          overview = next;
          connInfo = next.connection;
          renderConnPanel(true);
          renderHeaderStats();
        }
      }
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, 'bad');
    } finally {
      lock.dispose();
    }
  }

  async function runTestConnection() {
    const ws = wsUrlInput.value.trim();
    const selfId = selfIdInput.value.trim();
    const draftToken = tokenInput.value.trim();
    const lock = ui.disable(clearTokenBtn, testConnBtn, saveConnBtn, reconnectBtn, wsUrlInput, selfIdInput, tokenInput);
    connMsg.classList.remove('bad');
    connMsg.textContent = t.connTesting;
    try {
      const res = await ctx.invoke<{
        ok: boolean;
        account?: string;
        normalizedWsUrl?: string;
        groupCount?: number | null;
        friendCount?: number | null;
        latencyMs?: number;
        error?: string;
      }>('testConnection', [ws, selfId, draftToken]);
      if (signal.aborted) return;
      if (res.normalizedWsUrl) wsUrlInput.value = res.normalizedWsUrl;
      if (res.ok) {
        if (!selfIdInput.value.trim() && res.account) selfIdInput.value = res.account;
        const msg = fillTemplate(t.connTestOk, {
          account: res.account ?? '—',
          groups: res.groupCount ?? '?',
          friends: res.friendCount ?? '?',
          ms: res.latencyMs ?? 0,
        });
        connMsg.classList.remove('bad');
        connMsg.textContent = msg;
        ui.toast(msg);
      } else {
        const msg = fillTemplate(t.connTestFail, { error: res.error ?? t.error });
        connMsg.classList.add('bad');
        connMsg.textContent = msg;
        ui.toast(msg, 'bad');
      }
    } catch (e) {
      if (!signal.aborted) {
        const msg = fillTemplate(t.connTestFail, { error: e instanceof Error ? e.message : t.error });
        connMsg.classList.add('bad');
        connMsg.textContent = msg;
        ui.toast(msg, 'bad');
      }
    } finally {
      lock.dispose();
    }
  }

  async function saveAndReconnect() {
    let written=false;
    const ws = wsUrlInput.value.trim();
    const selfId = selfIdInput.value.trim();
    const draftToken = tokenInput.value.trim();
    if (selfId && !isValidQqId(selfId)) {
      ui.toast(t.tuningBadQq, 'bad');
      selfIdInput.focus();
      return;
    }
    const lock = ui.disable(clearTokenBtn, testConnBtn, saveConnBtn, reconnectBtn, wsUrlInput, selfIdInput, tokenInput, chatModeSelect);
    try {
      const nextMode = chatModeSelect.value;
      const res = await ctx.invoke<{
        ok: boolean;
        restarted: boolean;
        normalizedWsUrl: string;
        online: boolean;
        lastError: string;
      }>('saveConnection', [{
        wsUrl: ws,
        expectedSelfId: selfId,
        chatMode: nextMode,
        ...(draftToken ? { token: draftToken } : {}),
        enable: true,
      }]);
      if (signal.aborted) return;
      written = true;
      wsUrlInput.value = res.normalizedWsUrl;
      tokenInput.value = '';
      connInfo.wsUrl = res.normalizedWsUrl;
      connInfo.expectedSelfId = selfId;
      connInfo.requested = nextMode;
      connInfo.enabled = true;
      if (draftToken) connInfo.hasToken = true;
      await ctx.refresh();
      if (signal.aborted) return;
      if (res.online) {
        connMsg.classList.remove('bad');
        connMsg.textContent = '';
        ui.toast(t.connReconnected);
      } else {
        connMsg.classList.add('bad');
        connMsg.textContent = res.lastError || t.connStandbyHint;
        ui.toast(res.lastError || t.connStandbyHint, 'bad');
      }
      const next = await ctx.invoke<ChannelsOverview>('overview', []);
      if (signal.aborted) return;
      if (next.hasMonitor !== hasMonitor) {
        ctx.root.replaceChildren();
        await mountChannels(ctx);
        return;
      }
      overview = next;
      connInfo = next.connection;
      groupsPage = next.groupsPage;
      channels = next.channels;
      stats = next.stats;
      dmState = {
        enabled: next.dm.enabled,
        allowUsers: [...next.dm.allowUsers],
        maxPer10Minutes: next.dm.maxPer10Minutes ?? 12,
        friends: next.dm.friends,
      };
      renderConnPanel(true);
      renderHeaderStats();
      if (overview.hasMonitor) await refreshAll();
      else {
        ctx.root.replaceChildren();
        await mountChannels(ctx);
      }
    } catch (e) {
      if (!signal.aborted) {
        connMsg.classList.add('bad');
        connMsg.textContent=[written?t.savedReconnectFailed:'',e instanceof Error ? e.message : t.saveError].filter(Boolean).join(' ');
        ui.toast(connMsg.textContent,'bad');
      }
    } finally {
      lock.dispose();
    }
  }

  async function runReconnectOnly() {
    if (!connInfo.enabled) return;
    const lock = ui.disable(testConnBtn, saveConnBtn, reconnectBtn);
    try {
      await ctx.invoke('reconnect', []);
      if (signal.aborted) return;
      await ctx.refresh();
      ui.toast(t.connReconnected);
      if (overview.hasMonitor) await refreshAll();
      else {
        const next = await ctx.invoke<ChannelsOverview>('overview', []);
        if (!signal.aborted) {
          overview = next;
          connInfo = next.connection;
          renderConnPanel(true);
          renderHeaderStats();
        }
      }
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, 'bad');
    } finally {
      lock.dispose();
    }
  }
  renderConnPanel(true);

  function renderHeaderStats() {
    const groupCount = overview.hasMonitor
      ? channels.filter(c => c.kind === 'group' && c.listening).length
      : groupsPage.listening.length;
    const dmCount = dmState.enabled ? dmState.allowUsers.length : 0;
    const pills: HTMLElement[] = [
      ui.h('span', 'un-qqm-stat-pill un-qqm-tabular', fillTemplate(t.channelsListenStat, { count: groupCount })),
    ];
    if (dmState.enabled || dmCount > 0) {
      pills.push(ui.h('span', 'un-qqm-stat-pill un-qqm-tabular', fillTemplate(t.channelsDmStat, { count: dmCount })));
    }
    if (overview.hasMonitor) {
      const qPill = ui.h('span', 'un-qqm-stat-pill un-qqm-tabular', fillTemplate(t.channelsQueueStat, {
        running: stats.running,
        waiting: stats.waiting,
      }));
      if (stats.running > 0) qPill.classList.add('is-accent');
      pills.push(qPill);
    }
    statRow.replaceChildren(...pills);
  }

  // 标准模式 / 停用模式：无单 Core 监控流，直接呈现监听群与私聊设置双页签
  if (!overview.hasMonitor) {
    manageBtn.hidden = true;
    const bodyCard = ui.h('section', 'un-qqm-card');
    bodyCard.append(ui.h('p', 'un-qqm-desc', connInfo.mode==='standard'?t.channelsStandardHint:t.connModeOffline));
    mountManager(bodyCard, false);
    root.append(bodyCard);
    ctx.root.append(root);
    renderHeaderStats();
    return;
  }

  // 单 Core 双栏工作区（左侧通道清单 + 右侧实时触发动态流）
  const workspace = ui.h('section', 'un-qqm-card un-qqm-split-card');
  const split = ui.h('div', 'un-qqm-split');

  // 左栏：通道清单
  const rail = ui.h('aside', 'un-qqm-chan-rail');
  const picker = ui.h('button', 'un-qqm-picker');
  picker.type = 'button';
  const currentChannel = ui.h('strong');
  const pickerLabel = ui.h('span');
  picker.append(currentChannel, pickerLabel);
  const expandRail = disclosure(ctx, picker, rail, open => {
    pickerLabel.textContent = open ? t.channelsCollapse : t.channelsSwitch;
  });
  const kindSeg = ui.h('div', 'un-qqm-seg');
  const kindDefs: Array<{ id: 'all' | 'group' | 'dm'; label: string }> = [
    { id: 'all', label: t.channelsKindAll },
    { id: 'group', label: t.channelsKindGroup },
    { id: 'dm', label: t.channelsKindDm },
  ];
  const kindBtns = new Map<'all' | 'group' | 'dm', HTMLButtonElement>();
  for (const def of kindDefs) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'un-qqm-seg-btn';
    b.textContent = def.label;
    b.addEventListener('click', () => {
      if (kindFilter === def.id) return;
      kindFilter = def.id;
      renderRail();
    }, { signal });
    kindBtns.set(def.id, b);
    kindSeg.append(b);
  }

  const railSearchWrap = ui.h('div', 'un-qqm-search-box');
  railSearchWrap.append(svgIcon(doc, 'nori-star-lens', 14, 'un-qqm-icon un-qqm-search-ico'));
  const railSearch = ui.input({
    type: 'search',
    placeholder: t.channelsSearch,
    onInput: () => {
      railQuery = railSearch.value.trim().toLowerCase();
      renderRail();
    },
  });
  railSearch.setAttribute('aria-label', t.channelsSearch);
  railSearchWrap.append(railSearch);

  const railList = ui.h('div', 'un-qqm-chan-list');
  railList.setAttribute('role', 'group');
  railList.setAttribute('aria-label', t.filter);
  rail.append(kindSeg, railSearchWrap, railList);

  // 右栏：实时动态流
  const feedPane = ui.h('div', 'un-qqm-feed-pane');
  const feedHead = ui.h('div', 'un-qqm-feed-head');
  const feedTitle = ui.h('h4', 'un-qqm-feed-title', t.all);
  const feedTools = ui.h('div', 'un-qqm-actions');
  const latestBtn = qqmBtn(ctx, t.latest, undefined, {
    size: 'sm',
    onClick: () => { void loadFeed(undefined, false); },
  });
  latestBtn.hidden = true;
  const earlierBtn = qqmBtn(ctx, t.earlier, undefined, {
    size: 'sm',
    onClick: () => { if (nextCursor) void loadFeed(nextCursor, false); },
  });
  earlierBtn.disabled = true;
  feedTools.append(latestBtn, earlierBtn);
  feedHead.append(feedTitle, feedTools);

  const modeBar = ui.h('div', 'un-qqm-mode-bar');
  const modeDefs: Array<{ id: '' | 'group' | 'ambient' | 'dm'; label: string }> = [
    { id: '', label: t.channelsModeAll },
    { id: 'group', label: t.channelsModeGroup },
    { id: 'ambient', label: t.channelsModeAmbient },
    { id: 'dm', label: t.channelsModeDm },
  ];
  const modeBtns = new Map<'' | 'group' | 'ambient' | 'dm', HTMLButtonElement>();
  for (const def of modeDefs) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'un-qqm-chip-btn';
    b.textContent = def.label;
    b.addEventListener('click', () => {
      if (modeFilter === def.id) return;
      modeFilter = def.id;
      currentBefore = undefined;
      renderModeBar();
      void loadFeed(undefined, false);
    }, { signal });
    modeBtns.set(def.id, b);
    modeBar.append(b);
  }

  const feedList = ui.h('div', 'un-qqm-feed-list');
  feedList.dataset.choiceList = '';
  const feedMsg = ui.msgline();
  feedMsg.hidden = true;
  const retryFeed = ui.button(t.refreshLog, { size: 'sm', onClick: () => void loadFeed(currentBefore) });

  feedPane.append(feedHead, modeBar, feedMsg, feedList);
  split.append(picker, rail, feedPane);
  workspace.append(split);
  root.append(workspace);
  ctx.root.append(root);

  function channelByScope(scope: string): ChannelItem | undefined {
    return channels.find(c => c.scope === scope);
  }

  function channelLabelForRow(row: MonitorRow): string {
    const ch = channelByScope(row.scope);
    if (!ch) return row.scope.slice(0, 8);
    return ch.name !== ch.id ? `${ch.name} · ${ch.id}` : ch.group;
  }

  function outcome(row:Pick<Summary,'state'|'timedOut'>){
    const marks={confirmed:'✓',silent:'–',partial:'◐',running:'…',cancelled:'⊘',interrupted:'Ⅱ',uncertain:'?',rejected:'⊗',failed:'!'};
    const text=row.state==='cancelled'&&row.timedOut?t.timedOut:t[row.state];
    const tag=ui.h('span','un-qqm-outcome-tag',`${marks[row.state]} ${text}`);
    tag.dataset.result=row.state;
    return tag;
  }

  function pickChannel(scope: string) {
    if (picker.getClientRects().length) {
      expandRail(false);
      picker.focus({ preventScroll: true });
    }
    selectChannel(scope);
  }

  function selectChannel(scope: string) {
    if (selectedScope === scope) return;
    selectedScope = scope;
    ctx.memo.set('scope', scope);
    currentBefore = undefined;
    nextCursor = null;
    renderRail();
    void loadFeed(undefined, false);
  }

  function resetMissingChannel() {
    if (!selectedScope || channelByScope(selectedScope)) return false;
    selectChannel('');
    return true;
  }

  function renderModeBar() {
    for (const [id, btn] of modeBtns) {
      btn.classList.toggle('is-active', modeFilter === id);
      btn.setAttribute('aria-pressed', String(modeFilter === id));
    }
  }

  function renderRail() {
    for (const [id, btn] of kindBtns) {
      btn.classList.toggle('is-active', kindFilter === id);
      btn.setAttribute('aria-pressed', String(kindFilter === id));
    }

    const items: HTMLElement[] = [];

    // 「全部通道」置顶入口
    const allBtn = doc.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'un-qqm-chan-item';
    allBtn.dataset.choice = '';
    allBtn.setAttribute('aria-pressed', String(selectedScope === ''));
    if (selectedScope === '') allBtn.classList.add('is-active');
    const allMain = ui.h('span', 'un-qqm-chan-main');
    allMain.append(
      svgIcon(doc, 'nori-chats', 14, 'un-qqm-icon'),
      ui.h('span', 'un-qqm-chan-name', t.all),
    );
    const allCount = ui.h('span', 'un-qqm-chan-count un-qqm-tabular', String(channels.length));
    allBtn.append(allMain, allCount);
    allBtn.addEventListener('click', () => pickChannel(''), { signal });
    items.push(allBtn);

    const filtered = channels.filter(c => {
      if (kindFilter !== 'all' && c.kind !== kindFilter) return false;
      if (!railQuery) return true;
      return c.name.toLowerCase().includes(railQuery) || c.id.includes(railQuery);
    });

    if (!channels.length) {
      items.push(ui.h('div', 'un-qqm-rail-empty', t.channelsNoChannels));
    } else if (!filtered.length) {
      items.push(ui.h('div', 'un-qqm-rail-empty', t.noResults));
    } else {
      for (const ch of filtered) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'un-qqm-chan-item';
        tintChannel(btn,ch.id,ch.kind);
        btn.dataset.choice = ch.scope;
        btn.setAttribute('aria-pressed', String(selectedScope === ch.scope));
        if (selectedScope === ch.scope) btn.classList.add('is-active');

        const left = ui.h('div', 'un-qqm-chan-meta');
        const top = ui.h('div', 'un-qqm-chan-main');
        const dot = ui.h('span', `un-qqm-dot ${ch.listening ? 'is-on' : 'is-off'}`);
        dot.title = ch.listening ? t.listening : t.notListening;
        const nameEl = ui.h('span', 'un-qqm-chan-name', ch.name);
        top.append(
          dot,
          svgIcon(doc, ch.kind === 'dm' ? 'nori-heart-chat' : 'nori-chats', 13, 'un-qqm-icon'),
          nameEl,
        );
        left.append(top);
        left.append(ui.h('span','un-qqm-chan-sub',`${ch.id} · ${ch.listening?t.listening:t.notListening}`));
        if(ch.kind==='group'){
          const wake=ch.lastWake;
          const line=ui.h('span','un-qqm-wake',wake?`${t.wakeSession} ${wake.ts.slice(5,19).replace('T',' ')}`:t.wakeNone);
          if(wake)line.append(outcome(wake));
          left.append(line);
        }

        const right = ui.h('div', 'un-qqm-chan-badges');
        if (ch.ambientOn) {
          right.append(ui.h('span', 'un-qqm-micro-tag is-ambient', t.channelsAmbientBadge));
        }
        btn.append(left, right);
        btn.addEventListener('click', () => pickChannel(ch.scope), { signal });
        items.push(btn);
      }
    }

    replaceChoices(railList, ...items);
    const activeCh = selectedScope ? channelByScope(selectedScope) : undefined;
    feedTitle.textContent = activeCh ? `${activeCh.name} · ${activeCh.id}` : t.all;
    currentChannel.textContent = feedTitle.textContent;
  }

  function failureNote(row: Summary) {
    if (row.state !== 'failed') return '';
    if (row.timedOut) return t.timedOut;
    switch (row.reason) {
      case 'busy': return t.channelsFailedBusy;
      case 'untrusted': return t.channelsFailedUntrusted;
      case 'incomplete': return t.channelsFailedIncomplete;
      case 'unavailable': return t.channelsFailedUnavailable;
    }
    // 回执记录的是工具调用，不一定是失败原因。
    const receipt = row.receipts?.at(-1)?.trim();
    return receipt ? `${t.receipt} · ${receipt.length > 120 ? receipt.slice(0, 120) + '…' : receipt}` : '';
  }

  function renderFeed() {
    latestBtn.hidden = currentBefore === undefined;
    earlierBtn.disabled = !nextCursor || feedLoading;

    if (!feedRows.length) {
      feedList.replaceChildren(ui.h('div', 'un-qqm-empty-box', t.empty));
      return;
    }

    const nodes = feedRows.map(row => {
      const card = ui.h('div', 'un-qqm-feed-row');
      card.dataset.record=String(row.cursor??row.result);
      const channel=channelByScope(row.scope);
      if(channel)tintChannel(card,channel.id,channel.kind);
      const top = ui.h('div', 'un-qqm-feed-top');
      const left = ui.h('div', 'un-qqm-feed-ident');
      const time = ui.h('span', 'un-qqm-feed-time mono un-qqm-tabular', row.ts.slice(5, 19).replace('T', ' '));
      const modeText = row.followup?t.wakeFollowup:row.mode === 'ambient' ? t.modeAmbient : row.mode === 'dm' ? t.modeDm : t.wakeGroup;
      const modeBadge = ui.h(
        'span',
        `un-qqm-micro-tag ${row.followup?'is-followup':row.mode === 'ambient' ? 'is-ambient' : row.mode === 'dm' ? 'is-dm' : 'is-group'}`,
        modeText,
      );

      if (!selectedScope) left.append(ui.h('span', 'un-qqm-feed-chan', channelLabelForRow(row)));
      left.append(time,modeBadge, outcome(row));
      top.append(left);

      if (row.result) {
        const viewBtn = qqmBtn(ctx, t.detail, 'nori-eye', {
          size: 'sm',
          ariaLabel: `${t.detail} · ${channelLabelForRow(row)} · ${time.textContent}`,
          onClick: () => { void openDetail(row, viewBtn); },
        });
        viewBtn.dataset.choice = String(row.result);
        top.append(viewBtn);
      }

      const meta = ui.h('div', 'un-qqm-feed-meta un-qqm-tabular');
      if (row.state === 'interrupted') {
        meta.textContent = `${t.attachments} ${row.attachments}`;
      } else {
        const elapsed = typeof row.elapsedMs === 'number' ? formatMs(row.elapsedMs) : '';
        meta.textContent = elapsed
          ? fillTemplate(t.channelsMetrics, {
              elapsed,
              attachments: row.attachments,
              input: row.input,
              output: row.output,
            })
          : fillTemplate(t.channelsMetricsNoTime, {
              attachments: row.attachments,
              input: row.input,
              output: row.output,
            });
      }

      card.append(top);
      const note = failureNote(row);
      if (note) card.append(ui.h('p', 'un-qqm-failure', note));
      card.append(meta);
      return card;
    });

    replaceChoices(feedList, ...nodes);
  }

  async function openDetail(row: MonitorRow, btn: HTMLButtonElement) {
    const version = ++detailSerial;
    btn.disabled = true;
    try {
      const record = await ctx.invoke<MonitorDetail>('detail', [row.scope, row.result]);
      if (signal.aborted || version !== detailSerial) return;
      const timing = [
        record.waitMs ? `${t.detailWait} ${formatMs(record.waitMs)}` : '',
        typeof record.elapsedMs === 'number' ? `${t.detailProcessing} ${formatMs(record.elapsedMs)}` : '',
        typeof record.queuedMs === 'number' ? `${t.queued} ${formatMs(record.queuedMs)}` : '',
        typeof record.providerMs === 'number' ? `${t.provider} ${formatMs(record.providerMs)}` : '',
      ].filter(Boolean);
      activeDrawer?.dispose();
      const titleState = record.state === 'cancelled' && record.timedOut ? t.timedOut : t[record.state];
      const detail = ui.h('section', 'un-qqm-detail');
      const block = (label: string, body: string) => {
        const section = ui.h('div');
        section.append(ui.h('strong', null, label), ui.h('p', null, body));
        detail.append(section);
      };
      const fold = (title: string, body: string) => {
        const box = ui.h('details');
        box.append(ui.h('summary', null, title), ui.h('p', null, body));
        detail.append(box);
      };
      const line = (m: SceneLine) => {
        const who = m.repeat ? fillTemplate(t.detailRepeat, { count: m.repeat }) : m.sender;
        return `${[m.ref, who, m.replyTo ? `↪ ${m.replyTo}` : ''].filter(Boolean).join('  ')}\n${m.body || t.detailNoText}`;
      };
      const mode = record.followup ? t.wakeFollowup : record.mode === 'ambient' ? t.modeAmbient : record.mode === 'dm' ? t.modeDm : t.wakeGroup;
      detail.append(ui.h('small', null, `${mode} · ${record.ts.replace('T', ' ')}`));
      if (record.trigger) block(t.detailTrigger, line(record.trigger));
      else if (record.isolated || record.text === 'chat-turn/1') detail.append(ui.h('p', null, t.detailUnavailable));
      else if (record.text) detail.append(ui.h('p', null, record.text));
      if (record.sent) block(t.sent, record.sent);
      else if (record.archiveReply) block(t.detailArchived, record.archiveReply);
      else if (record.state === 'confirmed' || record.state === 'partial') {
        detail.append(ui.h('p', null, record.mode === 'dm' && record.isolated ? t.detailPrivate : t.detailMissing));
      }
      const note = record.state === 'partial' && record.isolated ? t.detailPartial : failureNote(record);
      if (note) detail.append(ui.h('p', 'un-qqm-failure', note));
      if (record.sameSecond) fold(t.detailNearby, record.sameSecond);
      if (record.context?.length) fold(fillTemplate(t.detailContext, { count: record.context.length }), record.context.map(line).join('\n\n'));
      if (record.receipts.length) block(t.receipt, record.receipts.join('\n'));
      if (timing.length) detail.append(ui.h('small', null, timing.join(' · ')));
      fold(t.detailDiagnostics, [record.run, record.session].filter(Boolean).join(' · '));
      const channel=channels.find(c=>c.scope===row.scope);
      if(channel)tintChannel(detail,channel.id,channel.kind);
      detail.tabIndex = 0;
      detail.setAttribute('role', 'region');
      detail.setAttribute('aria-label', t.detail);
      activeDrawer = panelDrawer(ctx, `${channelLabelForRow(row)} · ${titleState}`, detail, undefined, btn);
    } catch {
      if (!signal.aborted && version === detailSerial) ui.toast(t.error, 'bad');
    } finally {
      if (!signal.aborted) btn.disabled = false;
    }
  }

  async function loadFeed(before?: number, live = false) {
    const version = ++feedSerial;
    if (!live) {
      detailSerial++;
      feedRows = [];
      feedList.replaceChildren();
      nextCursor = null;
      currentBefore = before;
      earlierBtn.disabled = latestBtn.disabled = true;
    }
    feedLoading = true;
    feedDirty = false;
    feedMsg.hidden = true;
    feedList.setAttribute('aria-busy', 'true');
    try {
      const args: unknown[] = [selectedScope, before ?? null, modeFilter];
      const data = await ctx.invoke<FeedPage>('feed', args);
      if (signal.aborted || version !== feedSerial) return;
      const restore=live?rememberReadingPosition(feedList):undefined;
      stats = data.stats;
      channels = data.channels;
      if (resetMissingChannel()) return;
      if (data.rows.some(row => (selectedScope && row.scope !== selectedScope)
          || (modeFilter && (row.mode ?? 'group') !== modeFilter))) throw Error(t.error);
      currentBefore = before;
      nextCursor = data.next;
      feedRows = data.rows;
      renderHeaderStats();
      renderRail();
      renderFeed();
      restore?.();
    } catch {
      if (!signal.aborted && version === feedSerial) {
        feedMsg.replaceChildren(t.error, retryFeed);
        feedMsg.classList.add('bad');
        feedMsg.hidden = false;
      }
    } finally {
      if (!signal.aborted && version === feedSerial) {
        feedLoading = false;
        feedList.removeAttribute('aria-busy');
        latestBtn.disabled = false;
        earlierBtn.disabled = !nextCursor;
        if (feedDirty) scheduleFeed();
      }
    }
  }

  function scheduleFeed() {
    feedDirty = true;
    if (feedLoading || feedScheduled || signal.aborted) return;
    feedScheduled = true;
    ctx.timeout(() => {
      feedScheduled = false;
      if (feedDirty && !feedLoading && !signal.aborted) void loadFeed(currentBefore, true);
    }, 120);
  }

  async function refreshAll() {
    const version = ++overviewSerial;
    const epoch = ambientEpoch;
    const syncInputs = wsUrlInput.value === connInfo.wsUrl && selfIdInput.value === connInfo.expectedSelfId;
    const lock = ui.disable(refreshBtn, manageBtn);
    try {
      const next = await ctx.invoke<ChannelsOverview>('overview', []);
      if (signal.aborted || version !== overviewSerial) return;
      overview = next;
      const inputsClean = syncInputs && wsUrlInput.value === connInfo.wsUrl && selfIdInput.value === connInfo.expectedSelfId;
      connInfo = next.connection;
      groupsPage = next.groupsPage;
      channels = next.channels;
      dmState = {
        enabled: next.dm.enabled,
        allowUsers: [...next.dm.allowUsers],
        maxPer10Minutes: next.dm.maxPer10Minutes ?? 12,
        friends: next.dm.friends,
      };
      acceptAmbient(next.ambient.groups, epoch);
      stats = next.stats;
      renderConnPanel(inputsClean);
      renderHeaderStats();
      if (!hasMonitor || resetMissingChannel()) return;
      renderRail();
      await loadFeed(currentBefore, false);
    } catch {
      if (!signal.aborted && version === overviewSerial) ui.toast(t.error, 'bad');
    } finally {
      lock.dispose();
    }
  }

  function acceptAmbient(ids: string[], epoch: number) {
    if (epoch !== ambientEpoch || ambientWriting.size) return;
    ambientSaved = new Set(ids);
    ambientUnknown = false;
    syncAmbientButtons?.();
  }

  function ambientSelected(id: string) {
    return ambientPending.get(id) ?? ambientWriting.get(id) ?? ambientSaved.has(id);
  }

  // 宿主整表写入；尚未发送的操作按群合并，并基于上次确认的名单串行提交。
  async function toggleAmbientGroup(id: string) {
    ambientPending.set(id, !ambientSelected(id));
    ambientEpoch++;
    syncAmbientButtons?.();
    if (ambientWriting.size) return;
    const requested = new Map<string, boolean>();
    while (ambientPending.size && !signal.aborted) {
      ambientWriting = new Map(ambientPending);
      ambientPending.clear();
      const next = new Set(ambientSaved);
      for (const [group, allowed] of ambientWriting) {
        requested.set(group, allowed);
        if (allowed) next.add(group);
        else next.delete(group);
      }
      try {
        await ctx.setConfig('world:qqmote:ambient', { 'worlds.qqmote.ambient.groups': [...next].join(', ') });
        if (signal.aborted) return;
        ambientSaved = next;
      } catch {
        if (signal.aborted) return;
        try {
          const current = await ctx.invoke<ChannelsOverview>('overview', []);
          if (signal.aborted) return;
          ambientSaved = new Set(current.ambient.groups);
        } catch {
          if (signal.aborted) return;
          ambientPending.clear();
          ambientUnknown = true;
          ui.toast(t.channelsAmbientUnknown, 'bad');
        }
      } finally {
        ambientEpoch++;
        ambientWriting.clear();
        if (!signal.aborted) syncAmbientButtons?.();
      }
    }
    if (signal.aborted || ambientUnknown) return;
    const failed = [...requested].filter(([group, allowed]) => ambientSaved.has(group) !== allowed);
    if (failed.length) ui.toast(fillTemplate(t.channelsAmbientFailed, { groups: failed.map(([id]) => id).join(', ') }), 'bad');
    else ui.toast(t.channelsAmbientSaved);
    if (hasMonitor) scheduleFeed();
  }

  // 监听群聊与私聊白名单管理抽屉（支持大群数量搜索、勾选监听、旁听快捷切换与私聊白名单）
  function renderGroupsEditor(hostEl: HTMLElement, inDrawer: boolean) {
    let chosen = new Set(groupsPage.selected);
    let busy = false;
    let onlySelected = false;

    const container = ui.h('div', 'un-qqm-manage-panel');
    const toolbar = ui.rowbar();
    const search = ui.input({ type: 'search', cls: 'grow', placeholder: t.search, onInput: renderRows });
    search.setAttribute('aria-label', t.search);
    const addBtn = qqmBtn(ctx, t.manual, 'nori-sprout-plus', { size: 'sm', onClick: addManual });
    const reloadBtn = qqmBtn(ctx, t.refresh, 'nori-petal-refresh', {
      size: 'sm',
      iconOnly: true,
      onClick: () => { void reloadGroups(); },
    });
    toolbar.append(search, addBtn, reloadBtn);

    const issue = ui.msgline(t.unavailable, true);
    issue.setAttribute('role', 'alert');

    const listBox = ui.h('div', 'un-qqm-group-check-list');
    const emptyLine = ui.msgline(t.noResults);

    const footer = ui.h('div', 'un-qqm-manage-footer');
    const onlyCb = ui.checkbox(t.selectedOnly, {
      onChange: checked => {
        onlySelected = checked;
        renderRows();
      },
    });
    const summaryLine = ui.h('span', 'un-qqm-desc un-qqm-tabular');
    summaryLine.setAttribute('role', 'status');
    const saveBtn = qqmBtn(ctx, t.save, 'nori-bloom-check', {
      variant: 'primary',
      size: 'sm',
      onClick: () => { void saveGroups(); },
    });
    footer.append(onlyCb.el, summaryLine, saveBtn);
    const permission=ui.h('p','un-qqm-scope-note');
    container.append(permission, toolbar, issue, listBox, emptyLine, footer);
    hostEl.replaceChildren(container);

    const known = new Map<string, string>();
    function syncKnown() {
      known.clear();
      for (const g of groupsPage.groups ?? []) known.set(g.id, g.name);
      for (const id of groupsPage.selected) if (!known.has(id)) known.set(id, t.unlisted);
      for (const id of chosen) if (!known.has(id)) known.set(id, t.unlisted);
      issue.hidden = groupsPage.groups !== null && groupsPage.groups !== undefined;
    }

    function isDirty() {
      return chosen.size !== groupsPage.selected.length || [...chosen].some(id => !groupsPage.selected.includes(id));
    }

    function updateSummary() {
      const parts = [`${t.selected} ${chosen.size}`];
      if (groupsPage.groups) parts.push(`${t.discovered} ${groupsPage.groups.length}`);
      if (groupsPage.listening.length) parts.push(`${t.listening} ${groupsPage.listening.length}`);
      summaryLine.textContent = parts.join(' · ');
      saveBtn.disabled = busy || !isDirty();
    }

    const isAmbientUnsupported = () => connInfo.mode === 'standard'
      || (connInfo.delivery === 'isolated' && !connInfo.enhancements?.includes('ambient'));
    syncAmbientButtons = () => {
      const unsupported = isAmbientUnsupported();
      const status=ambientUnknown?t.channelsAmbientUnknown:!overview.ambient.enabled?t.ambientDisabled:
        connInfo.mode==='standard'?t.tuningAmbientStandardNote:
        connInfo.delivery==='isolated'&&!connInfo.enhancements?.includes('ambient')?t.ambientUnavailable:'';
      permission.textContent=[t.channelsGroupNote,status].filter(Boolean).join(' ');
      for (const btn of listBox.querySelectorAll<HTMLButtonElement>('button[data-ambient-id]')) {
        const id = btn.dataset.ambientId!;
        const selected = ambientSelected(id);
        btn.disabled = busy || unsupported || ambientUnknown || !groupsPage.selected.includes(id)||!groupsPage.listening.includes(id);
        if (unsupported) {
          btn.classList.remove('is-active');
          btn.setAttribute('aria-pressed', 'false');
          btn.setAttribute('aria-busy', 'false');
          btn.title = connInfo.mode === 'standard' ? t.tuningAmbientStandardNote : t.ambientUnavailable;
          btn.textContent = `${t.modeAmbient} · ${t.standardUnsupportedShort}`;
          continue;
        }
        btn.title = ambientUnknown ? t.channelsAmbientUnknown : !groupsPage.selected.includes(id)?t.pending:'';
        btn.classList.toggle('is-active', selected);
        btn.setAttribute('aria-pressed', String(selected));
        const writing=ambientWriting.has(id)||ambientPending.has(id);
        btn.setAttribute('aria-busy', String(writing));
        btn.textContent=writing?`${t.modeAmbient} …`:!groupsPage.selected.includes(id)?`${t.modeAmbient} · ${t.pending}`:
          !groupsPage.listening.includes(id)?`${t.modeAmbient} · ${t.notListening}`:t.channelsAmbientToggle;
      }
    };

    function renderRows() {
      const q = search.value.trim().toLowerCase();
      const entries = [...known.entries()].sort((a, b) => {
        const aSel = chosen.has(a[0]) ? 0 : 1;
        const bSel = chosen.has(b[0]) ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        return a[0].localeCompare(b[0]);
      });

      const nodes: HTMLElement[] = [];
      for (const [id, name] of entries) {
        if (onlySelected && !chosen.has(id)) continue;
        if (q && !(id.includes(q) || name.toLowerCase().includes(q))) continue;

        const row = ui.h('div', 'un-qqm-group-check-row');
        tintChannel(row,id);
        const label = ui.h('label', 'un-qqm-group-check-label');
        const input = doc.createElement('input');
        input.type = 'checkbox';
        input.dataset.choice = id;
        input.checked = chosen.has(id);
        input.disabled = busy;
        input.addEventListener('change', () => {
          if (input.checked) chosen.add(id);
          else chosen.delete(id);
          renderRows();
        }, { signal });

        const info = ui.h('div', 'un-qqm-group-check-info');
        info.append(
          ui.h('span', 'un-qqm-group-check-name', name),
          ui.h('span', 'un-qqm-chan-sub mono', id),
        );
        label.append(input, info);

        const right = ui.h('div', 'un-qqm-group-check-right');
        const isListening = groupsPage.listening.includes(id);
        const isSaved = groupsPage.selected.includes(id);
        const stateText = isListening && chosen.has(id)
          ? t.listening
          : chosen.has(id) !== isSaved
            ? t.pending
            : t.inactive;
        right.append(ui.pill(stateText, isListening && chosen.has(id) ? 'on' : 'plain'));

        if (chosen.has(id)) {
          const ambBtn = doc.createElement('button');
          ambBtn.type = 'button';
          ambBtn.className = 'un-qqm-chip-btn';
          ambBtn.dataset.ambientId = id;
          ambBtn.dataset.choice = `ambient:${id}`;
          ambBtn.setAttribute('aria-label', `${t.channelsAmbientToggle} · ${name} · ${id}`);
          ambBtn.textContent = isSaved?t.channelsAmbientToggle:`${t.modeAmbient} · ${t.pending}`;
          ambBtn.disabled = busy;
          ambBtn.addEventListener('click', () => { if (!busy && !isAmbientUnsupported()) void toggleAmbientGroup(id); }, { signal });
          right.append(ambBtn);
        }

        row.append(label, right);
        nodes.push(row);
      }

      replaceChoices(listBox, ...nodes);
      syncAmbientButtons?.();
      emptyLine.hidden = nodes.length > 0;
      updateSummary();
    }

    function addManual() {
      const id = search.value.trim();
      if (!isValidQqId(id)) {
        ui.toast(t.badId, 'bad');
        search.focus();
        return;
      }
      if (!known.has(id)) known.set(id, t.unlisted);
      chosen.add(id);
      search.value = '';
      renderRows();
    }

    async function reloadGroups() {
      if (busy) return;
      const epoch = ambientEpoch;
      busy = true;
      listBox.inert = true;
      const lock = ui.disable(search, addBtn, reloadBtn, saveBtn);
      try {
        const next = await ctx.invoke<ChannelsOverview>('overview', []);
        if (signal.aborted) return;
        overview = next;
        groupsPage = next.groupsPage;
        channels = next.channels;
        acceptAmbient(next.ambient.groups, epoch);
        chosen = new Set(groupsPage.selected);
        syncKnown();
        renderHeaderStats();
        if (hasMonitor && !resetMissingChannel()) renderRail();
      } catch (e) {
        if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, 'bad');
      } finally {
        busy = false;
        listBox.inert = false;
        lock.dispose();
        if (!signal.aborted && container.isConnected) renderRows();
      }
    }

    async function saveGroups() {
      if (busy) return;
      busy = true;
      listBox.inert = true;
      const lock = ui.disable(search, addBtn, reloadBtn, saveBtn);
      try {
        const res = await ctx.invoke<{ groupsPage: GroupsPage; channels: ChannelItem[]; stats: ChannelsOverview['stats'] }>(
          'saveGroups',
          [groupsPage.revision, [...chosen]],
        );
        if (signal.aborted) return;
        groupsPage = { ...groupsPage, ...res.groupsPage };
        channels = res.channels;
        stats = res.stats;
        chosen = new Set(groupsPage.selected);
        syncKnown();
        renderHeaderStats();
        if (hasMonitor && !resetMissingChannel()) {
          renderRail();
          void loadFeed(currentBefore);
        }
        ui.toast(t.saved);
        if (inDrawer) void ctx.refresh();
      } catch (e) {
        if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, 'bad');
      } finally {
        busy = false;
        listBox.inert = false;
        lock.dispose();
        if (!signal.aborted && container.isConnected) renderRows();
      }
    }

    search.addEventListener('keydown', ev => {
      if (!ev.isComposing && ev.key === 'Enter' && isValidQqId(search.value.trim())) {
        ev.preventDefault();
        addManual();
      }
    }, { signal });

    syncKnown();
    renderRows();
    return isDirty;
  }

  function renderDmEditor(hostEl: HTMLElement) {
    let draftEnabled = dmState.enabled;
    let busy = false;

    const wrap = ui.h('div', 'un-qqm-manage-panel');

    const settingsBar = ui.h('div', 'un-qqm-dm-settings-bar');
    const dmEnabledCb = ui.checkbox(t.dmEnabled, {
      checked: draftEnabled,
      onChange: checked => {
        draftEnabled = checked;
        syncDmUi();
      },
    });
    const maxInput = ui.input({
      type: 'number',
      value: String(dmState.maxPer10Minutes),
      cls: 'mono un-qqm-num-input',
      onInput: syncDmUi,
    });
    maxInput.min = '1';
    maxInput.max = '256';
    maxInput.step = '1';
    const maxField = ui.h('label', 'un-qqm-dm-rate-field');
    maxField.append(ui.h('span', 'un-qqm-field-label', t.dmMaxPer10Minutes), maxInput);
    settingsBar.append(dmEnabledCb.el, maxField, ui.pill(t.tuningColdTag, 'plain'));

    const saveBtns = ui.h('div', 'un-qqm-actions');
    const saveOnlyBtn = qqmBtn(ctx, t.tuningSaveOnly, 'nori-bloom-check', {
      size: 'sm',
      onClick: () => { void saveDm(false); },
    });
    const savePrimaryBtn = qqmBtn(ctx, connInfo.enabled ? t.tuningSaveRestart : t.save, 'nori-bloom-check', {
      variant: 'primary',
      size: 'sm',
      onClick: () => { void saveDm(connInfo.enabled); },
    });
    saveBtns.append(saveOnlyBtn, savePrimaryBtn);

    const pickerWrap = ui.h('div');
    const picker = createFriendPicker(ctx, {
      t,
      initialSelected: dmState.allowUsers,
      savedSelected: dmState.allowUsers,
      friends: dmState.friends,
      actionButton: saveBtns,
      onRefresh: async () => {
        const res = await ctx.invoke<{ friends: FriendItem[] | null }>('friends', []);
        dmState.friends = res.friends;
        return res.friends;
      },
      onChange: () => { syncDmUi(); },
    });
    pickerWrap.append(picker.el);
    wrap.append(settingsBar, pickerWrap);
    hostEl.replaceChildren(wrap);

    function isDirty(): boolean {
      const ids = picker.getSelected();
      const usersChanged = ids.length !== dmState.allowUsers.length
        || ids.some(id => !dmState.allowUsers.includes(id));
      return draftEnabled !== dmState.enabled
        || Number(maxInput.value) !== dmState.maxPer10Minutes
        || usersChanged;
    }

    function syncDmUi() {
      const dirty = isDirty();
      pickerWrap.classList.toggle('is-muted', !draftEnabled);
      saveOnlyBtn.hidden = !(dirty && connInfo.enabled);
      saveOnlyBtn.disabled = busy || !dirty;
      savePrimaryBtn.disabled = busy || !dirty;
    }

    syncDmUi();

    async function saveDm(withRestart: boolean) {
      if (busy || signal.aborted) return;
      const parsedMax = Number(maxInput.value.trim());
      if (!Number.isSafeInteger(parsedMax) || parsedMax < 1 || parsedMax > 256) {
        ui.toast(t.tuningBadRange, 'bad');
        maxInput.focus();
        return;
      }
      const nextUsers = picker.getSelected();
      const patch: Record<string, string | number | boolean> = {};
      if (draftEnabled !== dmState.enabled) patch['worlds.qqmote.dm.enabled'] = draftEnabled;
      if (parsedMax !== dmState.maxPer10Minutes) patch['worlds.qqmote.dm.maxPer10Minutes'] = parsedMax;
      const usersChanged = nextUsers.length !== dmState.allowUsers.length
        || nextUsers.some(id => !dmState.allowUsers.includes(id));
      if (usersChanged) patch['worlds.qqmote.dm.allowUsers'] = nextUsers.join(', ');
      if (!Object.keys(patch).length) return;

      busy = true;
      const lock = ui.disable(saveOnlyBtn, savePrimaryBtn, dmEnabledCb.input, maxInput);
      let written=false;
      picker.setDisabled(true);
      try {
        await ctx.setConfig('world:qqmote:dm', patch);
        written=true;
        if (signal.aborted) return;
        dmState.enabled = draftEnabled;
        dmState.maxPer10Minutes = parsedMax;
        dmState.allowUsers = nextUsers;
        picker.setSaved(nextUsers);
        renderHeaderStats();
        if (withRestart && connInfo.enabled) {
          await ctx.invoke('reconnect', []);
          if (signal.aborted) return;
          await ctx.refresh();
          ui.toast(t.tuningRestarted);
          if (overview.hasMonitor) void refreshAll();
        } else {
          ui.toast(t.channelsDmSaved);
        }
      } catch (e) {
        if (!signal.aborted) ui.toast(written?t.savedReconnectFailed:e instanceof Error ? e.message : t.saveError, 'bad');
      } finally {
        busy = false;
        picker.setDisabled(false);
        lock.dispose();
        syncDmUi();
      }
    }
    return isDirty;
  }

  // 内嵌页和抽屉都保留两边的草稿，首次查看私聊时才创建好友列表。
  function mountManager(body: HTMLElement, inDrawer: boolean) {
    const tabBar = ui.h('div', 'un-qqm-seg');
    const groups = ui.h('div');
    const dm = ui.h('div');
    dm.hidden = true;

    const gTab = doc.createElement('button');
    gTab.type = 'button';
    gTab.className = 'un-qqm-seg-btn is-active';
    gTab.setAttribute('aria-pressed', 'true');
    gTab.textContent = t.channelsGroupsTab;

    const dTab = doc.createElement('button');
    dTab.type = 'button';
    dTab.className = 'un-qqm-seg-btn';
    dTab.setAttribute('aria-pressed', 'false');
    dTab.textContent = t.channelsDmTab;

    const groupsDirty = renderGroupsEditor(groups, inDrawer);
    let dmDirty: (() => boolean) | undefined;
    managerDirty = () => groupsDirty() || !!dmDirty?.();
    function switchTab(showDm: boolean) {
      if (showDm) dmDirty ??= renderDmEditor(dm);
      groups.hidden = showDm;
      dm.hidden = !showDm;
      gTab.classList.toggle('is-active', !showDm);
      gTab.setAttribute('aria-pressed', String(!showDm));
      dTab.classList.toggle('is-active', showDm);
      dTab.setAttribute('aria-pressed', String(showDm));
    }

    gTab.addEventListener('click', () => switchTab(false), { signal });
    dTab.addEventListener('click', () => switchTab(true), { signal });
    tabBar.append(gTab, dTab);
    body.append(tabBar, groups, dm);
  }

  function openManageDrawer() {
    detailSerial++;
    activeDrawer?.dispose();
    const body = ui.h('div', 'un-qqm-drawer-body');
    mountManager(body, true);
    activeDrawer = panelDrawer(ctx, t.channelsManageTitle, body, () => {
      managerDirty = undefined;
      syncAmbientButtons = undefined;
    });
  }

  renderHeaderStats();
  renderRail();
  renderModeBar();
  void loadFeed(undefined, false);
  ctx.stream({ message: scheduleFeed });
}
