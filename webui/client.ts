import type { ConfigValue } from 'cortico/core/config-schema.ts';
import type { WebUiClientBundle, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import type { StickersConfig } from '../src/config.ts';
import type zh from '../src/locales/zh.json';
import type { AutoTagStatus, StealerStats } from '../src/sticker-ai.ts';
import { isStickerTagBatchSize, STICKER_TAG_BATCH } from '../src/sticker-batch.ts';
import type { FolderInfo, StickerClearResult, StickerListResult, StickerScanResult, StickerTone, StickerViewItem } from '../src/stickers.ts';
import { mountChannels } from './channels.ts';
import { svgIcon } from './icons.ts';
import {
  confirmChange, createGroupFilter, disclosure, fillTemplate, formatBytes, integerFields, isAllowedRemoteUrl,
  panelDrawer, qqmBtn, replaceChoices, splitIdInput, groupCheck, rememberReadingPosition,
} from './shared.ts';
import { mountTuning } from './tuning.ts';

type StickersPage = StickerListResult<typeof zh> & {
  mode?: 'single-core' | 'standard' | 'offline';
  activeVisionSupported?: boolean;
  autoTagStatus?: AutoTagStatus;
  autoTagAvailable?: boolean;
  autoTagReason?: string;
  stealerStats?: StealerStats;
  stickerCfg?: StickersConfig;
  hasVisionKey?: boolean;
  groups?: { id: string; name: string; listening?:boolean }[];
};

function cloneStickerCfg(cfg?: StickersConfig): StickersConfig {
  return {
    enabled: cfg?.enabled === true,
    minTextGap: cfg?.minTextGap ?? 2,
    deliveryMode: cfg?.deliveryMode === 'separate' ? 'separate' : 'inline',
    maxPerGroupPerDay: cfg?.maxPerGroupPerDay ?? 24,
    autoTag: {
      provider: cfg?.autoTag?.provider === 'active' || cfg?.autoTag?.provider === 'custom'
        ? cfg.autoTag.provider : 'auto',
      apiBaseUrl: cfg?.autoTag?.apiBaseUrl ?? '',
      model: cfg?.autoTag?.model ?? '',
      batchSize: cfg?.autoTag?.batchSize ?? STICKER_TAG_BATCH.defaultSize,
    },
    steal: {
      enabled: cfg?.steal?.enabled === true,
      maxCandidates: cfg?.steal?.maxCandidates ?? 300,
      minSeenToDownload: cfg?.steal?.minSeenToDownload ?? 2,
      maxPerGroupPerHour: cfg?.steal?.maxPerGroupPerHour ?? 6,
      maxPerDay: cfg?.steal?.maxPerDay ?? 40,
      maxStaticKb: cfg?.steal?.maxStaticKb ?? 512,
      maxGifKb: cfg?.steal?.maxGifKb ?? 2048,
      groups: cfg?.steal?.groups ?? '',
      autoPromoteMinSeen: cfg?.steal?.autoPromoteMinSeen ?? 0,
    },
  };
}

function normIdList(raw: string): string {
  return splitIdInput(raw).join(', ');
}

let stickerPanelId = 0;

async function mountStickers(ctx: WebUiPanelContext) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  const state = {
    search: '',
    status: 'all' as 'all' | 'untagged' | 'mood' | 'missing' | 'candidate' | 'blocked' | 'trash',
    tags: new Set<string>(),
    match: 'all' as 'all' | 'any',
    folder: '',
    page: 0,
    expandCustom: false,
  };

  let data = await ctx.invoke<StickersPage>('list', [{}]);
  if (signal.aborted) return;
  const { t } = data;
  const moodSet = new Set<string>(data.moods);
  const thumbMap = new Map<string, string>();
  const scopeOf = () => state.status === 'candidate' || state.status === 'blocked' || state.status === 'trash'
    ? state.status : 'library';
  type Scope = ReturnType<typeof scopeOf>;
  const selections = {
    library: new Map<string, string>(), candidate: new Map<string, string>(),
    blocked: new Map<string, string>(), trash: new Map<string, string>(),
  };
  let scope: Scope = 'library';
  let selected = selections.library;
  let onlySelected = false;
  let anchor = '';
  let batchBusy = false;
  let ownedJob: { id: number; scope: Scope } | undefined;

  let cfgBaseline = cloneStickerCfg(data.stickerCfg);
  let cfgDraft = cloneStickerCfg(data.stickerCfg);
  let cfgSaving = false;

  let loadGen = 0;
  let thumbGen = 0;
  let searchGen = 0;
  let busy = false;
  let activeDrawer: ReturnType<typeof ui.drawer> | undefined;
  let editorDirty: (() => boolean) | undefined;

  const root = ui.h('div', 'un-qqm-root');

  const numbers = integerFields(ctx, syncSettingsUi, t.tuningBadRange);
  const { numInput } = numbers;

  function fieldBox(label: string, control: HTMLElement): HTMLLabelElement {
    const box = ui.h('label', 'un-qqm-field-box');
    box.append(ui.h('span', 'un-qqm-field-label', label), control);
    return box;
  }

  function toggleRow(cb: ReturnType<typeof ui.checkbox>): HTMLDivElement {
    const row = ui.h('div', 'un-qqm-toggle-row');
    row.append(cb.el);
    return row;
  }

  // 1. 顶部总览 + 搜索 + 文件夹 + 状态筛选卡片
  const headCard = ui.h('section', 'un-qqm-card');
  const headBar = ui.h('div', 'un-qqm-headbar');
  const titleGroup = ui.h('div', 'un-qqm-title-group');
  const titleBadge = ui.h('span', 'un-qqm-title-icon');
  titleBadge.append(svgIcon(doc, 'nori-moon-frame', 16, 'un-qqm-icon'));
  const titleEl = ui.h('h3', 'un-qqm-title', t.stickersTitle);
  titleGroup.append(titleBadge, titleEl);

  const headActions = ui.h('div', 'un-qqm-actions');
  const scanBtn = qqmBtn(ctx, t.stickersScan, 'nori-open-folder', {
    variant: 'primary',
    size: 'sm',
    onClick: () => void runScan(),
  });
  const aiTagBtn = qqmBtn(ctx, t.stickersAiTagBtn, 'nori-star-lens', {
    size: 'sm',
    onClick: () => void runAutoTagBatch(),
  });
  const savedBatchCount = ui.h('span', 'un-qqm-tabular');
  aiTagBtn.append(savedBatchCount);
  const aiStopBtn = qqmBtn(ctx, t.stickersAiTagStop, 'nori-ink-cross', {
    variant: 'danger',
    size: 'sm',
    onClick: () => void stopAutoTag(),
  });
  aiStopBtn.hidden = true;
  const refreshBtn = qqmBtn(ctx, t.stickersRefresh, 'nori-petal-refresh', {
    size: 'sm',
    onClick: () => void fetchList(state.page),
  });
  const pruneBtn = qqmBtn(ctx, t.stickersPrune, 'nori-broom', {
    variant: 'danger',
    size: 'sm',
    onClick: () => void runPrune(),
  });
  pruneBtn.hidden = true;
  const emptyTrashBtn = qqmBtn(ctx, t.stickersEmptyTrashBtn, 'nori-broom', {
    variant: 'danger',
    size: 'sm',
    onClick: () => void runEmptyTrash(),
  });
  emptyTrashBtn.hidden = true;
  const clearCandidatesBtn = qqmBtn(ctx, t.stickersClearCandidatesBtn, 'nori-broom', {
    variant: 'danger',
    size: 'sm',
    onClick: () => void runClearCandidates(),
  });
  clearCandidatesBtn.hidden = true;
  const manageBtn = qqmBtn(ctx, t.stickersManageLibrary, undefined, { size: 'sm' });
  const tools = ui.h('div', 'un-qqm-actions un-qqm-library-tools');
  disclosure(ctx, manageBtn, tools, open => { tools.hidden = !open; });
  headActions.append(manageBtn, refreshBtn, clearCandidatesBtn, emptyTrashBtn);
  headBar.append(titleGroup, headActions);

  // 醒目 AI 打标进行中 / 失败横幅（空闲时完全隐藏，零视觉负担）
  const aiBanner = ui.h('div', 'un-qqm-ai-banner');
  aiBanner.setAttribute('role', 'status');
  aiBanner.setAttribute('aria-live', 'polite');
  aiBanner.hidden = true;
  const aiBannerTop = ui.h('div', 'un-qqm-ai-banner-top');
  const aiBannerIdent = ui.h('div', 'un-qqm-ai-banner-ident');
  const aiPulseDot = ui.h('span', 'un-qqm-pulse-dot');
  const aiBannerTitle = ui.h('strong', 'un-qqm-ai-banner-title');
  const aiBannerText = ui.h('span', 'un-qqm-ai-banner-text un-qqm-tabular');
  aiBannerIdent.append(aiPulseDot, aiBannerTitle, aiBannerText);
  aiBannerTop.append(aiBannerIdent, aiStopBtn);
  const aiTrack = ui.h('div', 'un-qqm-progress-track');
  const aiFill = ui.h('div', 'un-qqm-progress-fill');
  aiTrack.append(aiFill);
  aiBanner.append(aiBannerTop, aiTrack);

  const toolbar = ui.h('div', 'un-qqm-toolbar');
  const searchBox = ui.h('div', 'un-qqm-search-box');
  searchBox.append(svgIcon(doc, 'nori-star-lens', 14, 'un-qqm-icon un-qqm-search-ico'));
  const searchInput = ui.input({
    type: 'search',
    placeholder: t.stickersSearchHint,
    onInput: () => {
      onlySelected = false;
      state.search = searchInput.value;
      const ticket = ++searchGen;
      ctx.timeout(() => {
        if (!signal.aborted && ticket === searchGen) void fetchList(0);
      }, 180);
    },
    onCommit: () => {
      searchGen++;
      state.search = searchInput.value;
      void fetchList(0);
    },
  });
  searchInput.setAttribute('aria-label', t.stickersSearchHint);
  searchBox.append(searchInput);

  const folderSelect = ui.select({
    cls: 'un-qqm-folder-select',
    onChange: val => {
      onlySelected = false;
      state.folder = val;
      void fetchList(0);
    },
  });
  folderSelect.setAttribute('aria-label', t.stickersFolderAll);

  const folderManageBtn = qqmBtn(ctx, t.stickersFolderManage, 'nori-mail-folder', {
    size: 'sm',
    onClick: () => openFolderManager(),
  });

  const statusSeg = ui.h('div', 'un-qqm-seg');
  statusSeg.setAttribute('role', 'group');
  statusSeg.setAttribute('aria-label', t.stickersStatusAll);

  const folderCaptionStrip = ui.h('div', 'un-qqm-folder-caption');
  folderCaptionStrip.hidden = true;
  const folderCaptionText = ui.h('span', 'un-qqm-folder-caption-text');
  const folderCaptionEdit = qqmBtn(ctx, t.stickersFolderEditDesc, 'nori-pencil', {
    size: 'sm',
    onClick: () => openFolderManager(state.folder),
  });
  folderCaptionStrip.append(folderCaptionText, folderCaptionEdit);

  const stealerStatsStrip = ui.h('div', 'un-qqm-stealer-strip un-qqm-tabular');
  stealerStatsStrip.hidden = true;

  tools.append(scanBtn, aiTagBtn, folderManageBtn, pruneBtn);
  toolbar.append(searchBox, folderSelect, statusSeg);
  const report = ui.h('details', 'un-qqm-report');
  const reportSummary = ui.h('summary');
  const reportList = ui.h('div', 'un-qqm-results');
  const reportPager = ui.h('div', 'un-qqm-actions');
  const reportPrev = qqmBtn(ctx, t.stickersPrevPage, undefined, { size: 'sm', onClick: () => showReportPage(reportPage - 1) });
  const reportNext = qqmBtn(ctx, t.stickersNextPage, undefined, { size: 'sm', onClick: () => showReportPage(reportPage + 1) });
  const reportPageLabel = ui.h('span', 'un-qqm-tabular');
  reportPager.append(reportPrev, reportPageLabel, reportNext);
  report.append(reportSummary, reportList, reportPager);
  const aiHint=ui.h('p','un-qqm-desc');
  const stdVisionBanner = ui.h('div', 'un-qqm-compat-note');
  stdVisionBanner.hidden = true;
  const stdVisionText = ui.h('span');
  const stdVisionJumpBtn = qqmBtn(ctx, t.stickersConfigureVisionBtn, 'nori-bloom-gear', {
    size: 'sm',
    onClick: () => {
      (settingsSheet.el as HTMLDetailsElement).open = true;
      advFold.open = true;
      tagUrlInput.focus();
    },
  });
  stdVisionBanner.append(stdVisionText, stdVisionJumpBtn);
  const checkTask=qqmBtn(ctx,t.checkTask,'nori-petal-refresh',{onClick:()=>{checkTask.hidden=true;startAiPoll();}});
  checkTask.hidden=true;
  headCard.append(headBar, tools, stdVisionBanner, aiHint, checkTask, aiBanner, report, toolbar, folderCaptionStrip, stealerStatsStrip);

  // 2. 表情发图、AI 打标与偷图采集设置（从策略页整合并入，默认收起，全热生效）
  const settingsSheet = ui.foldSheet('stickers-settings', {
    title: t.tuningCardStickers,
    defaultOpen: false,
  });
  const settingsH3 = settingsSheet.el.querySelector('summary > h3');
  if (settingsH3) {
    settingsH3.prepend(svgIcon(doc, 'nori-smile', 15, 'un-qqm-icon'));
    settingsH3.append(ui.pill(t.tuningHotTag, 'on'));
  }

  const stickersEnabledCb = ui.checkbox(t.stickers, {
    checked: cfgDraft.enabled,
    onChange: checked => { cfgDraft.enabled = checked; syncSettingsUi(); },
  });

  const deliverySeg = ui.segmented([
    { value: 'inline', label: t.stickersDeliveryInline },
    { value: 'separate', label: t.stickersDeliverySeparate },
  ], {
    value: cfgDraft.deliveryMode,
    size: 'sm',
    onSelect: v => {
      cfgDraft.deliveryMode = v === 'separate' ? 'separate' : 'inline';
      syncSettingsUi();
    },
  });
  const deliveryBlock = ui.h('div', 'un-qqm-field-block');
  deliveryBlock.append(ui.h('div', 'un-qqm-field-label', t.stickersDeliveryMode), deliverySeg.el);

  const maxDayInput = numInput(cfgDraft.maxPerGroupPerDay, 0, 200, v => {
    cfgDraft.maxPerGroupPerDay = v; syncSettingsUi();
  });
  const primaryGrid = ui.h('div', 'un-qqm-form-grid-2');
  const maxDayField = fieldBox(t.stickersMaxPerDay, maxDayInput);
  maxDayField.append(ui.h('span', 'un-qqm-desc', t.stickersMaxPerDayHint));
  primaryGrid.append(deliveryBlock, maxDayField);

  const gapBlock = ui.h('div', 'un-qqm-field-block');
  gapBlock.append(ui.h('div', 'un-qqm-field-label', t.stickersMinTextGap));
  const gapSeg = ui.h('div', 'un-qqm-seg un-qqm-gap-seg');
  const gapBtns = new Map<number, HTMLButtonElement>();
  for (let n = 0; n <= 5; n++) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'un-qqm-seg-btn un-qqm-tabular';
    b.textContent = String(n);
    b.addEventListener('click', () => {
      cfgDraft.minTextGap = n;
      syncSettingsUi();
    }, { signal });
    gapBtns.set(n, b);
    gapSeg.append(b);
  }
  gapBlock.append(gapSeg);

  // 高级设置：AI 自动打标与安全偷图
  const advKey = 'adv:stickers-panel';
  const advFold = doc.createElement('details');
  advFold.className = 'un-qqm-adv-fold';
  advFold.open = ctx.memo.get<boolean>(advKey, false);
  const advSummary = doc.createElement('summary');
  const advNote = ui.h('span', 'un-qqm-adv-note un-qqm-tabular');
  advSummary.append(
    ui.h('span', 'un-qqm-adv-tag', t.tuningAdvBadge),
    ui.h('span', 'un-qqm-adv-title', t.tuningAdvStickers),
    advNote,
  );
  const advBody = ui.h('div', 'un-qqm-adv-body');
  advFold.append(advSummary, advBody);
  advFold.addEventListener('toggle', () => { ctx.memo.set(advKey, advFold.open); }, { signal });

  const tagBatchField = ui.h('label', 'un-qqm-tag-batch un-qqm-field-label');
  const tagBatchInput = ui.h('input');
  tagBatchInput.type = 'range';
  tagBatchInput.min = String(STICKER_TAG_BATCH.min);
  tagBatchInput.max = String(STICKER_TAG_BATCH.max);
  tagBatchInput.step = '1';
  tagBatchInput.value = String(cfgDraft.autoTag.batchSize);
  tagBatchInput.id = `un-qqm-tag-batch-${++stickerPanelId}`;
  tagBatchField.htmlFor = tagBatchInput.id;
  const tagBatchCount = ui.h('span', 'un-qqm-tabular');
  tagBatchCount.setAttribute('aria-hidden', 'true');
  const tagBatchHint = ui.h('p', 'un-qqm-desc', t.stickersAutoTagBatchSizeHint);
  tagBatchHint.id = `${tagBatchInput.id}-hint`;
  tagBatchInput.setAttribute('aria-describedby', tagBatchHint.id);
  tagBatchField.append(ui.h('span', null, t.stickersAutoTagBatchSize), tagBatchInput, tagBatchCount);
  tagBatchInput.addEventListener('input', () => {
    cfgDraft.autoTag.batchSize = tagBatchInput.valueAsNumber;
    syncSettingsUi();
  }, { signal });
  const tagProviderSeg = ui.segmented([
    { value: 'auto', label: t.stickersAutoTagProviderAuto },
    { value: 'active', label: t.stickersAutoTagProviderActive },
    { value: 'custom', label: t.stickersAutoTagProviderCustom },
  ], {
    value: cfgDraft.autoTag.provider,
    size: 'sm',
    onSelect: v => {
      cfgDraft.autoTag.provider = v === 'active' || v === 'custom' ? v : 'auto';
      syncSettingsUi();
    },
  });
  const tagUrlInput = ui.input({
    value: cfgDraft.autoTag.apiBaseUrl,
    cls: 'mono',
    placeholder: 'https://api.siliconflow.cn/v1',
    onInput: () => { cfgDraft.autoTag.apiBaseUrl = tagUrlInput.value; syncSettingsUi(); },
  });
  const tagModelInput = ui.input({
    value: cfgDraft.autoTag.model,
    cls: 'mono',
    placeholder: 'Qwen/Qwen2.5-VL-7B-Instruct',
    onInput: () => { cfgDraft.autoTag.model = tagModelInput.value; syncSettingsUi(); },
  });
  const tagVisionKeyInput = ui.input({
    type: 'password',
    value: '',
    cls: 'mono',
    placeholder: data.hasVisionKey ? t.stickersVisionKeySavedPlaceholder : t.stickersVisionKeyEmptyPlaceholder,
    onInput: () => { syncSettingsUi(); },
  });
  tagVisionKeyInput.autocomplete = 'new-password';
  const clearVisionKeyBtn = qqmBtn(ctx, t.stickersVisionKeyClear, 'nori-ink-cross', {
    size: 'sm',
    onClick: () => { void runClearVisionKey(); },
  });
  const tagActiveWarn = ui.h('p', 'un-qqm-compat-note', t.stickersStandardActiveWarn);
  tagActiveWarn.hidden = true;
  const tagKeyHintEl = ui.h('p', 'un-qqm-desc');
  const tagKeyActionRow = ui.h('div', 'un-qqm-custom-input-row');
  tagKeyActionRow.append(tagVisionKeyInput, clearVisionKeyBtn);
  const autoTagBlock = ui.h('div', 'un-qqm-field-block');
  const autoTagGrid = ui.h('div', 'un-qqm-form-grid');
  autoTagGrid.append(
    fieldBox(t.stickersAutoTagUrl, tagUrlInput),
    fieldBox(t.stickersAutoTagModel, tagModelInput),
  );
  autoTagBlock.append(
    ui.h('div', 'un-qqm-field-label', t.stickersAutoTagProvider),
    tagProviderSeg.el,
    tagActiveWarn,
    tagBatchField,
    tagBatchHint,
    autoTagGrid,
    fieldBox(t.stickersAutoTagKeyLabel, tagKeyActionRow),
    tagKeyHintEl,
  );

  const stealEnabledCb = ui.checkbox(t.stickersStealEnabled, {
    checked: cfgDraft.steal.enabled,
    onChange: checked => {
      cfgDraft.steal.enabled = checked;
      if(!checked&&needGroup()){
        cfgDraft.steal.groups=cfgBaseline.steal.groups;
        collection.value=splitIdInput(cfgDraft.steal.groups).length?'some':'all';
      }
      syncSettingsUi();
    },
  });
  const stealMinSeenInput = numInput(cfgDraft.steal.minSeenToDownload, 1, 10, v => {
    cfgDraft.steal.minSeenToDownload = v; syncSettingsUi();
  });
  const stealMaxGroupHrInput = numInput(cfgDraft.steal.maxPerGroupPerHour, 1, 60, v => {
    cfgDraft.steal.maxPerGroupPerHour = v; syncSettingsUi();
  });
  const stealMaxDayInput = numInput(cfgDraft.steal.maxPerDay, 5, 300, v => {
    cfgDraft.steal.maxPerDay = v; syncSettingsUi();
  });
  const stealMaxStaticKbInput = numInput(cfgDraft.steal.maxStaticKb, 64, 2048, v => {
    cfgDraft.steal.maxStaticKb = v; syncSettingsUi();
  });
  const stealMaxGifKbInput = numInput(cfgDraft.steal.maxGifKb, 64, 2048, v => {
    cfgDraft.steal.maxGifKb = v; syncSettingsUi();
  });
  const stealCapInput = numInput(cfgDraft.steal.maxCandidates, 20, 500, v => {
    cfgDraft.steal.maxCandidates = v; syncSettingsUi();
  });
  const stealPromoteInput = numInput(cfgDraft.steal.autoPromoteMinSeen, 0, 20, v => {
    cfgDraft.steal.autoPromoteMinSeen = v; syncSettingsUi();
  }, v => v === 1 ? t.stickersStealAutoPromoteHint : '');
  const stealGroupsBlock = ui.h('div', 'un-qqm-field-block');
  stealGroupsBlock.append(ui.h('div', 'un-qqm-field-label', t.stickersStealGroups));
  const stealGroupFilter = createGroupFilter(ctx, t, () => renderStealGroups());
  const stealGroupCloud = ui.h('div', 'un-qqm-group-pick');
  const collection=ui.h('select','field');
  collection.setAttribute('aria-label',t.stickersStealGroups);
  for(const [key,title] of [['all',t.pickAllListening],['some',t.pickSpecific]]){
    const option=ui.h('option',null,title);option.value=key;collection.append(option);
  }
  collection.value=splitIdInput(cfgDraft.steal.groups).length?'some':'all';
  collection.onchange=()=>{
    cfgDraft.steal.groups=collection.value==='all'?'':cfgBaseline.steal.groups;
    syncSettingsUi();
  };
  const needGroup=()=>collection.value==='some'&&!splitIdInput(cfgDraft.steal.groups).length;
  stealGroupsBlock.append(collection,stealGroupFilter.bar, stealGroupCloud);

  const stealBlock = ui.h('div', 'un-qqm-field-block un-qqm-peer-block');
  const stealPromoteBox = fieldBox(t.stickersStealAutoPromote, stealPromoteInput);
  const stealPromoteVisionHint = ui.h('span', 'un-qqm-desc', t.stickersAutoPromoteNeedVision);
  stealPromoteVisionHint.hidden = true;
  stealPromoteBox.append(stealPromoteVisionHint);
  const stealGrid = ui.h('div', 'un-qqm-form-grid');
  stealGrid.append(
    fieldBox(t.stickersStealMinSeen, stealMinSeenInput),
    fieldBox(t.stickersStealMaxGroupHour, stealMaxGroupHrInput),
    fieldBox(t.stickersStealMaxDay, stealMaxDayInput),
    fieldBox(t.stickersStealMaxStaticKb, stealMaxStaticKbInput),
    fieldBox(t.stickersStealMaxGifKb, stealMaxGifKbInput),
    fieldBox(t.stickersStealMaxCandidates, stealCapInput),
    stealPromoteBox,
  );
  stealBlock.append(
    toggleRow(stealEnabledCb),
    ui.h('p', 'un-qqm-desc', t.stickersStealEnabledHint),
    stealGrid,
    stealGroupsBlock,
  );
  advBody.append(autoTagBlock, stealBlock);

  const cfgSaveBar = ui.h('div', 'un-qqm-inline-savebar');
  const cfgSaveStatus = ui.h('span', 'un-qqm-save-status');
  cfgSaveStatus.setAttribute('role', 'status');
  const cfgSaveBtns = ui.h('div', 'un-qqm-actions');
  const cfgDiscardBtn = qqmBtn(ctx, t.tuningDiscard, undefined, {
    size: 'sm',
    onClick: () => {
      cfgDraft = cloneStickerCfg(cfgBaseline);
      tagVisionKeyInput.value = '';
      hydrateSettingsControls();
      syncSettingsUi();
    },
  });
  const cfgSaveBtn = qqmBtn(ctx, t.tuningSaveHot, 'nori-bloom-check', {
    variant: 'primary',
    size: 'sm',
    onClick: () => { void submitSettingsSave(); },
  });
  cfgSaveBtns.append(cfgDiscardBtn, cfgSaveBtn);
  cfgSaveBar.append(cfgSaveStatus, cfgSaveBtns);

  const settingsSubStack = ui.h('div', 'un-qqm-sub-stack');
  settingsSubStack.append(primaryGrid, gapBlock, advFold);
  settingsSheet.body.append(toggleRow(stickersEnabledCb), settingsSubStack, cfgSaveBar);

  function computeSettingsDiff(): Record<string, ConfigValue> {
    const patch: Record<string, ConfigValue> = {};
    if (cfgDraft.enabled !== cfgBaseline.enabled) patch['worlds.qqmote.stickers.enabled'] = cfgDraft.enabled;
    if (cfgDraft.minTextGap !== cfgBaseline.minTextGap) patch['worlds.qqmote.stickers.minTextGap'] = cfgDraft.minTextGap;
    if (cfgDraft.deliveryMode !== cfgBaseline.deliveryMode) patch['worlds.qqmote.stickers.deliveryMode'] = cfgDraft.deliveryMode;
    if (cfgDraft.maxPerGroupPerDay !== cfgBaseline.maxPerGroupPerDay) {
      patch['worlds.qqmote.stickers.maxPerGroupPerDay'] = cfgDraft.maxPerGroupPerDay;
    }
    if (cfgDraft.autoTag.provider !== cfgBaseline.autoTag.provider) {
      patch['worlds.qqmote.stickers.autoTag.provider'] = cfgDraft.autoTag.provider;
    }
    if (cfgDraft.autoTag.apiBaseUrl.trim() !== cfgBaseline.autoTag.apiBaseUrl.trim()) {
      patch['worlds.qqmote.stickers.autoTag.apiBaseUrl'] = cfgDraft.autoTag.apiBaseUrl.trim();
    }
    if (cfgDraft.autoTag.model.trim() !== cfgBaseline.autoTag.model.trim()) {
      patch['worlds.qqmote.stickers.autoTag.model'] = cfgDraft.autoTag.model.trim();
    }
    if (cfgDraft.autoTag.batchSize !== cfgBaseline.autoTag.batchSize) {
      patch['worlds.qqmote.stickers.autoTag.batchSize'] = cfgDraft.autoTag.batchSize;
    }
    if (cfgDraft.steal.enabled !== cfgBaseline.steal.enabled) {
      patch['worlds.qqmote.stickers.steal.enabled'] = cfgDraft.steal.enabled;
    }
    if (cfgDraft.steal.maxCandidates !== cfgBaseline.steal.maxCandidates) {
      patch['worlds.qqmote.stickers.steal.maxCandidates'] = cfgDraft.steal.maxCandidates;
    }
    if (cfgDraft.steal.minSeenToDownload !== cfgBaseline.steal.minSeenToDownload) {
      patch['worlds.qqmote.stickers.steal.minSeenToDownload'] = cfgDraft.steal.minSeenToDownload;
    }
    if (cfgDraft.steal.maxPerGroupPerHour !== cfgBaseline.steal.maxPerGroupPerHour) {
      patch['worlds.qqmote.stickers.steal.maxPerGroupPerHour'] = cfgDraft.steal.maxPerGroupPerHour;
    }
    if (cfgDraft.steal.maxPerDay !== cfgBaseline.steal.maxPerDay) {
      patch['worlds.qqmote.stickers.steal.maxPerDay'] = cfgDraft.steal.maxPerDay;
    }
    if (cfgDraft.steal.maxStaticKb !== cfgBaseline.steal.maxStaticKb) {
      patch['worlds.qqmote.stickers.steal.maxStaticKb'] = cfgDraft.steal.maxStaticKb;
    }
    if (cfgDraft.steal.maxGifKb !== cfgBaseline.steal.maxGifKb) {
      patch['worlds.qqmote.stickers.steal.maxGifKb'] = cfgDraft.steal.maxGifKb;
    }
    const sgNew = normIdList(cfgDraft.steal.groups);
    const sgOld = normIdList(cfgBaseline.steal.groups);
    if (sgNew !== sgOld) patch['worlds.qqmote.stickers.steal.groups'] = sgNew;
    if (cfgDraft.steal.autoPromoteMinSeen !== cfgBaseline.steal.autoPromoteMinSeen) {
      patch['worlds.qqmote.stickers.steal.autoPromoteMinSeen'] = cfgDraft.steal.autoPromoteMinSeen;
    }
    return patch;
  }

  function hydrateSettingsControls() {
    collection.value=splitIdInput(cfgDraft.steal.groups).length?'some':'all';
    stickersEnabledCb.setChecked(cfgDraft.enabled);
    deliverySeg.setValue(cfgDraft.deliveryMode);
    maxDayInput.value = String(cfgDraft.maxPerGroupPerDay);
    tagProviderSeg.setValue(cfgDraft.autoTag.provider);
    tagUrlInput.value = cfgDraft.autoTag.apiBaseUrl;
    tagModelInput.value = cfgDraft.autoTag.model;
    tagBatchInput.value = String(cfgDraft.autoTag.batchSize);
    stealEnabledCb.setChecked(cfgDraft.steal.enabled);
    stealMinSeenInput.value = String(cfgDraft.steal.minSeenToDownload);
    stealMaxGroupHrInput.value = String(cfgDraft.steal.maxPerGroupPerHour);
    stealMaxDayInput.value = String(cfgDraft.steal.maxPerDay);
    stealMaxStaticKbInput.value = String(cfgDraft.steal.maxStaticKb);
    stealMaxGifKbInput.value = String(cfgDraft.steal.maxGifKb);
    stealCapInput.value = String(cfgDraft.steal.maxCandidates);
    stealPromoteInput.value = String(cfgDraft.steal.autoPromoteMinSeen);
  }

  function renderStealGroups() {
    collection.disabled=!cfgDraft.steal.enabled;
    stealGroupCloud.hidden=!cfgDraft.steal.enabled||collection.value==='all';
    if(stealGroupCloud.hidden){stealGroupFilter.bar.hidden=true;return;}
    const groups = data.groups ?? [];
    const picked = new Set(splitIdInput(cfgDraft.steal.groups));
    if (!groups.length) {
      stealGroupFilter.bar.hidden = true;
      stealGroupCloud.classList.remove('is-scroll');
      stealGroupCloud.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningAmbientGroupsEmpty));
      return;
    }
    const { items, large } = stealGroupFilter.apply(groups, picked);
    stealGroupCloud.classList.toggle('is-scroll', large);
    if (!items.length) {
      stealGroupCloud.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.tuningGroupNoMatch));
      return;
    }
    const saved=new Set(splitIdInput(cfgBaseline.steal.groups));
    replaceChoices(stealGroupCloud, ...items.map(g =>
      groupCheck(ctx,t,g,picked.has(g.id),saved.has(g.id),()=>{
        const next = new Set(splitIdInput(cfgDraft.steal.groups));
        if (next.has(g.id)) next.delete(g.id);
        else next.add(g.id);
        cfgDraft.steal.groups = [...next].join(', ');
        syncSettingsUi();
      })));
  }

  function syncSettingsUi() {
    const deliveryLabel = cfgDraft.deliveryMode === 'separate'
      ? t.stickersDeliverySeparate : t.stickersDeliveryInline;
    const tagProvLabel = cfgDraft.autoTag.provider === 'custom'
      ? t.stickersAutoTagProviderCustom
      : cfgDraft.autoTag.provider === 'active'
        ? t.stickersAutoTagProviderActive
        : t.stickersAutoTagProviderAuto;
    const stealLabel = cfgDraft.steal.enabled ? t.tuningOn : t.tuningOff;
    const send=cfgDraft.enabled?fillTemplate(t.tuningNoteStickersOn,{delivery:deliveryLabel,gap:cfgDraft.minTextGap}):t.tuningOff;
    const region=collection.value==='all'?t.pickAllListening:`${t.pickSpecific} ${splitIdInput(cfgDraft.steal.groups).length}`;
    settingsSheet.note.textContent=[settingsDirty()?t.pending:'',`${t.sendLabel} ${send}`,`${t.stickersStealShort} ${stealLabel}`,cfgDraft.steal.enabled?region:''].filter(Boolean).join(' · ');
    advNote.textContent = fillTemplate(t.tuningAdvStickersNote, { provider: tagProvLabel, steal: stealLabel });
    savedBatchCount.textContent = fillTemplate(t.stickersAutoTagBatchValue, { count: cfgBaseline.autoTag.batchSize });
    const batchText = fillTemplate(t.stickersAutoTagBatchValue, { count: cfgDraft.autoTag.batchSize });
    tagBatchCount.textContent = batchText;
    tagBatchInput.setAttribute('aria-valuetext', batchText);
    tagKeyHintEl.textContent = fillTemplate(t.stickersAutoTagKeyHint, {
      state: data.hasVisionKey ? t.connTokenSet : t.connTokenUnset,
    });
    tagVisionKeyInput.placeholder = data.hasVisionKey
      ? t.stickersVisionKeySavedPlaceholder
      : t.stickersVisionKeyEmptyPlaceholder;
    clearVisionKeyBtn.hidden = !data.hasVisionKey;
    const isStandard = data.mode === 'standard';
    const activeProviderBtn = tagProviderSeg.el.querySelectorAll<HTMLButtonElement>('button')[1];
    if (activeProviderBtn) {
      activeProviderBtn.disabled = isStandard;
      activeProviderBtn.title = isStandard ? t.stickersStandardActiveDisabledTip : '';
    }
    tagActiveWarn.hidden = !(isStandard && cfgDraft.autoTag.provider === 'active');
    const hasDraftCustomVision = Boolean(
      cfgDraft.autoTag.apiBaseUrl.trim()
      && cfgDraft.autoTag.model.trim()
      && cfgDraft.autoTag.provider !== 'active',
    );
    const promoteBlockedByVision = isStandard && !hasDraftCustomVision && data.autoTagAvailable === false;
    for (const input of [
      stealMinSeenInput, stealMaxGroupHrInput, stealMaxDayInput,
      stealMaxStaticKbInput, stealMaxGifKbInput, stealCapInput,
    ]) {
      input.disabled = !cfgDraft.steal.enabled;
    }
    stealPromoteInput.disabled = !cfgDraft.steal.enabled || promoteBlockedByVision;
    stealPromoteVisionHint.hidden = !promoteBlockedByVision;
    settingsSubStack.classList.toggle('is-muted', !cfgDraft.enabled);
    for (const [n, btn] of gapBtns) {
      btn.classList.toggle('is-active', cfgDraft.minTextGap === n);
      btn.setAttribute('aria-pressed', String(cfgDraft.minTextGap === n));
    }
    renderStealGroups();

    const dirty = settingsDirty();
    cfgSaveBar.classList.toggle('is-dirty', dirty);
    cfgDiscardBtn.hidden = !dirty;
    cfgSaveBtn.disabled = cfgSaving || !dirty || needGroup();
    cfgDiscardBtn.disabled = cfgSaving;
    cfgSaveStatus.textContent = needGroup()?t.pickRequired:dirty ? t.tuningDirtyHot : t.tuningClean;
  }

  function settingsDirty() {
    return needGroup() || !!numbers.invalid() || !!tagVisionKeyInput.value.trim() || Object.keys(computeSettingsDiff()).length > 0;
  }

  function validateSettings(): string | null {
    if(needGroup())return t.pickRequired;
    const inRange = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max;
    if (!inRange(cfgDraft.maxPerGroupPerDay, 0, 200)
        || !isStickerTagBatchSize(cfgDraft.autoTag.batchSize)
        || !inRange(cfgDraft.steal.maxCandidates, 20, 500)
        || !inRange(cfgDraft.steal.minSeenToDownload, 1, 10)
        || !inRange(cfgDraft.steal.maxPerGroupPerHour, 1, 60)
        || !inRange(cfgDraft.steal.maxPerDay, 5, 300)
        || !inRange(cfgDraft.steal.maxStaticKb, 64, 2048)
        || !inRange(cfgDraft.steal.maxGifKb, 64, 2048)
        || (cfgDraft.steal.autoPromoteMinSeen !== 0 && !inRange(cfgDraft.steal.autoPromoteMinSeen, 2, 20))) {
      return t.tuningBadRange;
    }
    if (cfgDraft.autoTag.apiBaseUrl.trim() && !isAllowedRemoteUrl(cfgDraft.autoTag.apiBaseUrl)) {
      return t.tuningVisionBadUrl;
    }
    return null;
  }

  async function runClearVisionKey() {
    if (!data.hasVisionKey || cfgSaving || signal.aborted) return;
    cfgSaving = true;
    const lock = ui.disable(clearVisionKeyBtn, cfgSaveBtn, cfgDiscardBtn, tagVisionKeyInput);
    try {
      await ctx.invoke('saveVisionKey', [{ clear: true }]);
      if (signal.aborted) return;
      tagVisionKeyInput.value = '';
      data.hasVisionKey = false;
      ui.toast(t.stickersVisionKeyCleared);
      await fetchList(state.page);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
    } finally {
      cfgSaving = false;
      lock.dispose();
      syncSettingsUi();
    }
  }

  async function submitSettingsSave() {
    if (cfgSaving || signal.aborted || !numbers.validate()) return;
    const err = validateSettings();
    if (err) {
      ui.toast(err, 'bad');
      return;
    }
    const patch = computeSettingsDiff();
    const draftVisionKey = tagVisionKeyInput.value.trim();
    if (!Object.keys(patch).length && !draftVisionKey) return;
    const submitted = cloneStickerCfg(cfgDraft);
    cfgSaving = true;
    const lock = ui.disable(cfgSaveBtn, cfgDiscardBtn, clearVisionKeyBtn, tagVisionKeyInput);
    try {
      if (draftVisionKey) {
        await ctx.invoke('saveVisionKey', [{ key: draftVisionKey }]);
        if (signal.aborted) return;
        tagVisionKeyInput.value = '';
        data.hasVisionKey = true;
      }
      if (Object.keys(patch).length) {
        await ctx.setConfig('world:qqmote', patch);
        if (signal.aborted) return;
        cfgBaseline = submitted;
      }
      ui.toast(t.tuningSavedHot);
      await fetchList(state.page);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
    } finally {
      cfgSaving = false;
      lock.dispose();
      syncSettingsUi();
    }
  }

  // 折起时摘要仍显示生效中的筛选条件。
  const filterCard = ui.foldSheet('stickers-tags', { title: t.stickersFilterTags, defaultOpen: false });
  filterCard.el.classList.add('un-qqm-tag-filter');
  const moodGroup = ui.h('div', 'un-qqm-tag-group');
  const customGroup = ui.h('div', 'un-qqm-tag-group');
  filterCard.body.append(moodGroup, customGroup);

  // 4. 表情包缩略图网格 + 分页卡片
  const galleryCard = ui.h('section', 'un-qqm-card');
  const gridHost = ui.h('div');
  gridHost.dataset.choiceList = '';
  const pager = ui.h('div', 'un-qqm-pager');
  const pageInfo = ui.h('span', 'un-qqm-chip un-qqm-tabular');
  const pageBtns = ui.h('div', 'un-qqm-actions');
  const prevBtn = qqmBtn(ctx, t.stickersPrevPage, undefined, {
    size: 'sm',
    onClick: () => { if (data.page > 0) void fetchList(data.page - 1); },
  });
  const nextBtn = qqmBtn(ctx, t.stickersNextPage, undefined, {
    size: 'sm',
    onClick: () => { if (data.page + 1 < data.pages) void fetchList(data.page + 1); },
  });
  pageBtns.append(prevBtn, nextBtn);
  pager.append(pageInfo, pageBtns);
  const selectBar = ui.h('div', 'un-qqm-actions un-qqm-select-bar');
  const pageLabel = ui.h('label', 'un-qqm-check');
  const pageCheck = ui.h('input');
  pageCheck.type = 'checkbox';
  pageCheck.addEventListener('change', () => choose(data.items.map(i => i.file), pageCheck.checked), { signal });
  pageLabel.append(pageCheck, t.batchPage);
  const allMatches = qqmBtn(ctx, '', undefined, { size: 'sm', onClick: () => choose(data.matches, true) });
  const countLabel = ui.h('strong', 'un-qqm-tabular');
  countLabel.setAttribute('role', 'status');
  const review = qqmBtn(ctx, '', undefined, { size: 'sm', onClick: () => {
    onlySelected = !onlySelected;
    void fetchList(0);
  } });
  const deselect = qqmBtn(ctx, t.batchNone, undefined, { size: 'sm', onClick: () => choose([...selected.keys()], false) });
  const folderTarget = ui.select({ cls: 'un-qqm-batch-folder' });
  folderTarget.setAttribute('aria-label', t.stickersFolderField);
  const labels = {
    move: t.batchMove, tag: t.batchTag, clear: t.batchClear, promote: t.stickersPromoteBtn,
    disable: t.batchDisable, enable: t.stickersRestoreBtn, restore: t.stickersRestoreBtn, delete: t.batchDelete,
  };
  type Action = keyof typeof labels;
  const operations: Record<Scope, Action[]> = {
    library: ['move', 'tag', 'clear'], candidate: ['promote', 'tag', 'disable'],
    blocked: ['enable'], trash: ['restore', 'delete'],
  };
  const buttons = (Object.keys(labels) as Action[]).map(action => {
    const btn = qqmBtn(ctx, labels[action], undefined, {
      size: 'sm', variant: action === 'delete' || action === 'clear' ? 'danger' : 'default',
      onClick: () => void (action === 'tag' ? runAutoTagBatch() : applyBatch(action)),
    });
    return { action, btn };
  });
  selectBar.append(pageLabel, allMatches, countLabel, review, deselect, folderTarget, ...buttons.map(b => b.btn));
  galleryCard.append(selectBar, gridHost, pager);

  function choose(files: string[], checked: boolean) {
    if (batchBusy || aiStarting || data.autoTagStatus?.running) return;
    const hashes = new Map(data.members.map(([file, sha]) => [file, sha]));
    for (const file of files) {
      const hash = hashes.get(file);
      if (checked && hash) selected.set(file, hash);
      else selected.delete(file);
    }
    if (onlySelected && !checked) {
      if (!selected.size) onlySelected = false;
      void fetchList(state.page);
    }
    syncSelection();
  }

  function syncSelection() {
    const locked = batchBusy || aiStarting || !!data.autoTagStatus?.running;
    const n = selected.size;
    const checked = data.items.filter(i => selected.has(i.file)).length;
    pageCheck.checked = !!checked && checked === data.items.length;
    pageCheck.indeterminate = checked > 0 && !pageCheck.checked;
    pageCheck.disabled = locked || !data.items.length;
    allMatches.textContent = fillTemplate(t.batchAll, { count: data.filtered });
    allMatches.hidden = onlySelected || data.pages <= 1;
    allMatches.disabled = locked || data.matches.every(f => selected.has(f));
    countLabel.textContent = n ? fillTemplate(t.batchCount, { count: n }) : '';
    countLabel.hidden = deselect.hidden = review.hidden = !n;
    review.textContent = onlySelected ? t.batchBack : t.batchOnly;
    deselect.disabled = locked;
    folderTarget.hidden = !n || (scope !== 'library' && scope !== 'candidate');
    folderTarget.disabled = locked;
    aiTagBtn.hidden = !!n || !!data.autoTagStatus?.running;
    for (const { action, btn } of buttons) {
      btn.hidden = !n || !operations[scope].includes(action);
      btn.disabled = locked || (action === 'tag' && data.autoTagAvailable === false);
      if (action === 'tag') btn.title = data.autoTagReason || '';
    }
    for (const input of gridHost.querySelectorAll<HTMLInputElement>('.un-qqm-pick input')) {
      input.checked = selected.has(input.value);
      input.disabled = locked;
    }
  }

  async function applyBatch(action: Exclude<Action, 'tag'>) {
    if (!selected.size || busy || batchBusy || aiStarting || data.autoTagStatus?.running) return;
    const files = [...selected.keys()];
    const target = folderTarget.value;
    const revision = data.revision;
    const selection = selected;
    const title = labels[action];
    const wording = action === 'clear' ? t.batchClearConfirm : action === 'delete' ? t.batchDeleteConfirm : t.batchConfirm;
    batchBusy = true;
    try {
      if (action !== 'move' && action !== 'promote' && !await confirmChange(ctx, {
        title, danger: action === 'clear' || action === 'delete',
        body: fillTemplate(wording, { count: files.length, action: title }),
      })) return;
      if (signal.aborted) return;
      syncSelection();
      const res = await ctx.invoke<{ failed?: number }>('batch', [revision, action, files, target]);
      if (signal.aborted) return;
      const failed = res.failed ?? 0;
      if (!failed) selection.clear();
      ui.toast(fillTemplate(t.batchDone, { count: files.length - failed, failed }), failed ? 'bad' : 'ok');
      await fetchList(state.page);
    } catch (err) {
      if (!signal.aborted) {
        ui.toast(err instanceof Error ? err.message : t.stickersLoadError, 'bad');
        await fetchList(state.page);
      }
    } finally {
      batchBusy = false;
      if (!signal.aborted) syncSelection();
    }
  }

  const retryList=qqmBtn(ctx,t.stickersLoadError+' · '+t.stickersRefresh,'nori-petal-refresh',{onClick:()=>void fetchList(state.page)});
  retryList.hidden=true;
  root.append(headCard, settingsSheet.el, filterCard.el,retryList, galleryCard);
  ctx.root.append(root);

  function makeChip(text: string, tone?: 'mint' | 'sakura' | 'lavender' | 'sky' | 'amber' | 'warn') {
    const el = ui.h('span', 'un-qqm-chip un-qqm-tabular', text);
    if (tone) el.dataset.tone = tone;
    return el;
  }

  function hasActiveFilters(): boolean {
    return state.tags.size > 0 || state.status !== 'all' || state.folder !== '' || state.search.trim().length > 0;
  }

  function clearFilters() {
    onlySelected = false;
    state.tags.clear();
    state.status = 'all';
    state.folder = '';
    state.search = '';
    searchInput.value = '';
    void fetchList(0);
  }

  const listing=()=>JSON.stringify([state.status,state.folder,state.search,[...state.tags],state.match,state.page,onlySelected]);
  let loadedListing=listing();
  async function fetchList(page: number) {
    const req = ++loadGen;
    const focus=doc.activeElement;
    const choice=focus instanceof HTMLElement&&galleryCard.contains(focus)?focus.dataset.choice:undefined;
    const index=choice?Array.from(gridHost.querySelectorAll('[data-choice]')).indexOf(focus!):-1;
    galleryCard.inert=true;
    galleryCard.setAttribute('aria-busy','true');
    clearCandidatesBtn.disabled=emptyTrashBtn.disabled=pruneBtn.disabled=true;
    const nextScope = scopeOf();
    if (scope !== nextScope || !selections[nextScope].size) onlySelected = false;
    state.page = Math.max(0, page);
    const requested=listing();
    try {
      const nextData = await ctx.invoke<StickersPage>('list', [{
        ...(onlySelected ? { selectedOnly: [...selected.keys()] } : {}),
        search: state.search.trim(),
        status: state.status,
        tags: [...state.tags],
        match: state.match,
        folder: state.folder,
        page: state.page,
      }]);
      if (signal.aborted || req !== loadGen) return;
      const hadDirtySettings = settingsDirty();
      scope = nextScope;
      selected = selections[scope];
      const hashes = new Map(nextData.members.map(([file, sha]) => [file, sha]));
      let changed = false;
      for (const [file, sha] of selected) {
        if (hashes.get(file) !== sha) {
          selected.delete(file);
          if (hashes.has(file)) changed = true;
        }
      }
      if (changed) ui.toast(t.batchChanged, 'bad');
      if (onlySelected && (!selected.size || changed)) return void fetchList(0);
      if (!nextData.matches.includes(anchor)) anchor = '';
      const restore=requested===loadedListing?rememberReadingPosition(gridHost):undefined;
      data = nextData;
      loadedListing=requested;
      if (nextData.stickerCfg) {
        cfgBaseline = cloneStickerCfg(nextData.stickerCfg);
        if (!hadDirtySettings) {
          cfgDraft = cloneStickerCfg(nextData.stickerCfg);
          hydrateSettingsControls();
        }
      }
      state.page = data.page;
      render();
      galleryCard.inert=false;
      galleryCard.removeAttribute('aria-busy');
      if(choice&&doc.activeElement===doc.body){
        const choices=Array.from(gridHost.querySelectorAll<HTMLElement>('[data-choice]'));
        const target=choices.find(n=>n.dataset.choice===choice)??choices[Math.min(index,choices.length-1)]
          ??statusSeg.querySelector<HTMLElement>('[aria-pressed=true]');
        target?.focus({preventScroll:true});
        if(!choices.length)target?.scrollIntoView({block:'nearest'});
      }
      restore?.();
      retryList.hidden=true;
      clearCandidatesBtn.disabled=emptyTrashBtn.disabled=pruneBtn.disabled=false;
      void hydrateThumbs();
    } catch (e) {
      if (!signal.aborted && req === loadGen) {
        retryList.hidden=false;
        galleryCard.removeAttribute('aria-busy');
        if(doc.activeElement===doc.body)retryList.focus();
        ui.toast(e instanceof Error ? e.message : t.stickersLoadError, 'bad');
      }
    }
  }

  async function hydrateThumbs() {
    const req = ++thumbGen;
    const needed = data.items
      .filter(item => !item.missing && !thumbMap.has(item.sha256))
      .map(item => item.file);
    if (!needed.length) return;
    try {
      const batch = await ctx.invoke<Record<string, string>>('thumbs', [needed]);
      if (signal.aborted || req !== thumbGen) return;
      let changed = false;
      for (const item of data.items) {
        const url = batch[item.file];
        if (url && !thumbMap.has(item.sha256)) {
          thumbMap.set(item.sha256, url);
          changed = true;
        }
      }
      if (changed) applyThumbImages();
    } catch {
      // 缩略图加载失败时保留占位，不打断筛选与打标
    }
  }

  function applyThumbImages() {
    for (const box of gridHost.querySelectorAll<HTMLElement>('[data-sha]')) {
      const sha = box.dataset.sha;
      if (!sha) continue;
      const url = thumbMap.get(sha);
      if (!url || box.querySelector('img')) continue;
      const img = doc.createElement('img');
      img.className = 'un-qqm-thumb-img';
      img.src = url;
      img.alt = box.dataset.name ?? '';
      img.loading = 'lazy';
      img.decoding = 'async';
      box.querySelector('.un-qqm-thumb-placeholder')?.remove();
      box.prepend(img);
    }
  }

  async function runScan() {
    if (busy || signal.aborted) return;
    busy = true;
    const lock = ui.disable(scanBtn, refreshBtn, pruneBtn);
    try {
      const res = await ctx.invoke<StickerScanResult>('scan', []);
      if (signal.aborted) return;
      ui.toast(fillTemplate(t.stickersScanDone, {
        total: res.total,
        added: res.added,
        moved: res.moved,
        updated: res.updated,
        missing: res.missing,
      }));
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersLoadError, 'bad');
    } finally {
      busy = false;
      lock.dispose();
    }
  }

  let aiPolling = false;
  let aiStarting = false;
  let aiStopping = false;
  let lastAiProcessed = -1;
  let onSingleDone: ((result: AutoTagStatus | Error) => void) | undefined;
  const outcomeLabels = {
    active: t.batchActive, queued: t.batchQueued, success: t.batchSuccess,
    failed: t.batchFailed, blocked: t.batchBlocked, skipped: t.batchSkipped,
  };
  let latestResults: NonNullable<AutoTagStatus['results']> = [];
  let reportJob: number | undefined;
  let reportPage = 0;
  let reportGeneration = 0;
  const outcomeByFile = new Map<string, typeof latestResults[number]['state']>();

  function renderReport(st?: AutoTagStatus) {
    if (st?.results?.length && st.mode !== 'single') {
      const newJob = reportJob !== st.job;
      reportJob = st.job;
      latestResults = st.results;
      outcomeByFile.clear();
      for (const row of latestResults) {
        if (row.state === 'active' || row.state === 'failed') outcomeByFile.set(row.file, row.state);
      }
      reportSummary.textContent = `${t.batchReport} · ${fillTemplate(t.stickersAiTagRunning, {
        processed: st.processed, total: st.total, succeeded: st.succeeded, blocked: st.blocked, failed: st.failed,
      })}`;
      if (newJob) showReportPage(0);
      else if (report.open) updateReportRows();
    }
    report.hidden = !latestResults.length;
  }

  function updateReportRows() {
    Array.from(reportList.children).forEach((line, i) => {
      const row = latestResults[reportPage * data.pageSize + i];
      if (!row) return;
      line.setAttribute('data-state', row.state);
      line.querySelector('strong')!.textContent = outcomeLabels[row.state];
    });
  }

  function showReportPage(page: number) {
    const gen = ++reportGeneration;
    const pages = Math.max(1, Math.ceil(latestResults.length / data.pageSize));
    reportPage = Math.min(pages - 1, Math.max(0, page));
    if (!report.open) return;
    reportPager.hidden = pages <= 1;
    reportPrev.disabled = reportPage === 0;
    reportNext.disabled = reportPage === pages - 1;
    reportPageLabel.textContent = `${reportPage + 1} / ${pages}`;
    const start = reportPage * data.pageSize;
    const rows = latestResults.slice(start, start + data.pageSize);
    const previews = new Map<string, HTMLImageElement>();
    reportList.replaceChildren(...rows.map(({ file }) => {
      const line = ui.h('div', 'un-qqm-result');
      const img = ui.h('img');
      img.alt = '';
      previews.set(file, img);
      line.append(img, ui.h('strong'), ui.h('span', null, file));
      return line;
    }));
    reportList.scrollTop = 0;
    updateReportRows();
    void ctx.invoke<Record<string, string>>('thumbs', [[...previews.keys()]]).then(urls => {
      if (signal.aborted || gen !== reportGeneration) return;
      for (const [file, img] of previews) if (urls[file]) img.src = urls[file];
    }).catch(() => { /* 文件移动或删除后仍可查看原路径和结果。 */ });
  }
  report.addEventListener('toggle', () => showReportPage(reportPage), { signal });

  function renderAutoTagState(st?: AutoTagStatus) {
    const isStandard = data.mode === 'standard';
    if (isStandard) {
      stdVisionBanner.hidden = false;
      if (data.autoTagAvailable) {
        stdVisionBanner.classList.add('is-ok');
        stdVisionText.textContent = t.stickersStandardVisionReady;
        stdVisionJumpBtn.hidden = true;
      } else {
        stdVisionBanner.classList.remove('is-ok');
        stdVisionText.textContent = t.stickersStandardNeedVision;
        stdVisionJumpBtn.hidden = false;
      }
      const isGenericReason = !data.autoTagReason || /未连接支持自动打标/.test(data.autoTagReason);
      aiHint.textContent = data.autoTagAvailable === false && !isGenericReason ? data.autoTagReason ?? '' : '';
      aiHint.hidden = !aiHint.textContent;
    } else {
      stdVisionBanner.hidden = true;
      aiHint.textContent = data.autoTagAvailable === false ? data.autoTagReason ?? '' : '';
      aiHint.hidden = !aiHint.textContent;
    }
    if(st)checkTask.hidden=true;
    const running = st?.running === true;
    renderReport(st);
    syncSelection();
    aiStopBtn.hidden = !running;
    aiTagBtn.disabled = aiStarting || data.autoTagAvailable === false;
    aiStopBtn.disabled = aiStopping || st?.aborted === true;
    if (data.autoTagAvailable === false && data.autoTagReason) {
      aiTagBtn.title = data.autoTagReason;
    } else {
      aiTagBtn.title = `${t.tuningCardStickers} → ${t.tuningAdvStickers} → ${t.stickersAutoTagBatchSize}`;
    }
    if (running && st) {
      aiBanner.hidden = false;
      aiBanner.classList.add('is-running');
      aiBanner.classList.remove('is-error');
      aiTrack.hidden = false;
      aiBannerTitle.textContent = st.aborted ? t.stickersAiTagStopping : t.stickersAiTagActiveTitle;
      aiBannerText.textContent = fillTemplate(t.stickersAiTagRunning, {
        processed: st.processed, total: st.total, succeeded: st.succeeded, blocked: st.blocked, failed: st.failed,
      });
      if (st.total > 0 && st.processed > 0) {
        const pct = Math.min(100, Math.max(4, Math.round((st.processed / st.total) * 100)));
        aiFill.classList.remove('is-indeterminate');
        aiFill.style.width = `${pct}%`;
      } else {
        aiFill.classList.add('is-indeterminate');
        aiFill.style.width = '';
      }
      startAiPoll();
    } else if (st && st.lastError && !running) {
      aiBanner.hidden = false;
      aiBanner.classList.remove('is-running');
      aiBanner.classList.add('is-error');
      aiTrack.hidden = true;
      aiBannerTitle.textContent = t.stickersAiTagFailTitle;
      aiBannerText.textContent = (st.succeeded > 0 || st.blocked > 0)
        ? fillTemplate(t.stickersAiTagPartialError, { succeeded: st.succeeded, failed: st.failed, error: st.lastError })
        : st.lastError;
    } else {
      aiBanner.hidden = true;
      aiBanner.classList.remove('is-running', 'is-error');
    }
    emptyTrashBtn.hidden = !(state.status === 'trash' && data.trashCount > 0);
    clearCandidatesBtn.hidden = !(state.status === 'candidate' && data.candidateCount > 0);
  }

  function startAiPoll() {
    if (aiPolling || signal.aborted) return;
    aiPolling = true;
    let failures=0;
    const tick = async () => {
      if (signal.aborted) { aiPolling = false; return; }
      try {
        const st = await ctx.invoke<AutoTagStatus>('autoTagStatus', []);
        failures=0;
        if (signal.aborted) { aiPolling = false; return; }
        data.autoTagStatus = st;
        if (ownedJob && ownedJob.id === st.job) {
          const set = selections[ownedJob.scope];
          for (const row of st.results ?? []) {
            if (row.state === 'success' || row.state === 'blocked') set.delete(row.file);
          }
          if (!st.running) ownedJob = undefined;
        }
        if (st.running && st.processed !== lastAiProcessed) {
          lastAiProcessed = st.processed;
          await fetchList(state.page);
        } else {
          renderAutoTagState(st);
        }
        if (st.running) {
          ctx.timeout(() => { void tick(); }, 900);
          return;
        }
        aiPolling = false;
        lastAiProcessed = -1;
        const single = onSingleDone;
        onSingleDone = undefined;
        if (single) {
          single(st);
        } else if (st.aborted) {
          ui.toast(t.stickersAiTagStopped);
        } else if (st.lastError) {
          const msg = (st.succeeded > 0 || st.blocked > 0)
            ? fillTemplate(t.stickersAiTagPartialError, { succeeded: st.succeeded, failed: st.failed, error: st.lastError })
            : st.lastError;
          ui.toast(msg, 'bad');
        } else {
          ui.toast(
            fillTemplate(t.stickersAiTagDone, { succeeded: st.succeeded, blocked: st.blocked, failed: st.failed }),
            'ok',
          );
        }
        await fetchList(state.page);
      } catch (e) {
        if(!signal.aborted&&++failures<=3){
          aiBannerText.textContent=t.pollInterrupted;
          if(failures===1)ui.toast(t.pollInterrupted,'bad');
          ctx.timeout(()=>void tick(),failures*1500);
          return;
        }
        aiPolling = false;
        if (signal.aborted) return;
        aiBanner.hidden=true;
        checkTask.hidden=false;
        const error = e instanceof Error ? e : new Error(t.stickersLoadError);
        const single = onSingleDone;
        onSingleDone = undefined;
        if (single) single(error);
        else ui.toast(error.message, 'bad');
      }
    };
    ctx.timeout(() => { void tick(); }, 600);
  }

  async function runAutoTagBatch() {
    if (busy || batchBusy || aiStarting || signal.aborted || data.autoTagStatus?.running) return;
    const files = [...selected.keys()];
    const revision = data.revision;
    const jobScope = scope;
    if (!files.length && !data.untaggedCount) {
      ui.toast(t.stickersAiTagEmpty, 'ok');
      return;
    }
    if (data.autoTagAvailable === false) {
      ui.toast(data.autoTagReason || t.stickersLoadError, 'bad');
      return;
    }
    aiStarting = aiTagBtn.disabled = true;
    try {
      const marked = data.members.filter(([file, , hasTags]) => selected.has(file) && hasTags).length;
      if (marked && !await confirmChange(ctx, {
        title: t.batchTag, danger: true, body: fillTemplate(t.batchOverwrite, { count: files.length, marked }),
      })) return;
      if (signal.aborted) return;
      syncSelection();
      const st = await ctx.invoke<AutoTagStatus>('autoTagStart', [files.length
        ? { mode: 'files', files, revision, overwrite: marked > 0 } : { mode: 'untagged' }]);
      if (signal.aborted) return;
      if (files.length && st.job && st.running) ownedJob = { id: st.job, scope: jobScope };
      data.autoTagStatus = st;
      if (!st.running && st.total === 0) {
        ui.toast(st.lastError || t.stickersAiTagEmpty, st.lastError ? 'bad' : 'ok');
      } else if (st.running) {
        ui.toast(fillTemplate(t.stickersAiTagStartedToast, { total: st.total }));
      }
      renderReport(st);
      renderGrid();
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersLoadError, 'bad');
    } finally {
      aiStarting = false;
      if (!signal.aborted) {
        renderAutoTagState(data.autoTagStatus);
        if (doc.activeElement === aiTagBtn || doc.activeElement?.matches('body')) {
          (aiTagBtn.hidden ? aiStopBtn : aiTagBtn).focus({ preventScroll: true });
        }
      }
    }
  }

  async function stopAutoTag() {
    if (signal.aborted || aiStopping) return;
    aiStopping = aiStopBtn.disabled = true;
    try {
      const st = await ctx.invoke<AutoTagStatus>('autoTagStop', []);
      if (signal.aborted) return;
      data.autoTagStatus = st;
      renderAutoTagState(st);
      if (doc.activeElement === aiStopBtn || doc.activeElement?.matches('body')) manageBtn.focus({ preventScroll: true });
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
    } finally {
      aiStopping = false;
      // stop() 会先回报 aborted，当前批次退出后 running 才变为 false。
      aiStopBtn.disabled = data.autoTagStatus?.aborted === true;
    }
  }

  async function runEmptyTrash() {
    if (busy || signal.aborted || !data.trashCount) return;
    const { revision, trashCount } = data;
    const ok = await confirmChange(ctx, {
      title: t.stickersEmptyTrashBtn, danger: true,
      body: fillTemplate(t.stickersEmptyTrashConfirm, { count: trashCount }),
    });
    if (!ok || signal.aborted) return;
    busy = true;
    const lock = ui.disable(emptyTrashBtn, scanBtn, refreshBtn);
    try {
      const res = await ctx.invoke<StickerClearResult>('emptyTrash', [revision]);
      if (signal.aborted) return;
      state.status = res.failed ? 'trash' : 'all';
      ui.toast(fillTemplate(t.stickersClearResult, { deleted: res.deleted, missing: res.missing, failed: res.failed }),
        res.failed ? 'bad' : undefined);
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
    } finally {
      busy = false;
      lock.dispose();
    }
  }

  async function runClearCandidates() {
    if (busy || signal.aborted || !data.candidateCount) return;
    const revision = data.revision;
    const ok = await confirmChange(ctx, {
      title: t.stickersClearCandidatesBtn,
      body: fillTemplate(t.stickersClearCandidatesConfirm, { count: data.candidateCount }),
      danger: true,
    });
    if (!ok || signal.aborted) return;
    busy = true;
    const lock = ui.disable(clearCandidatesBtn, scanBtn, refreshBtn);
    try {
      const res = await ctx.invoke<StickerClearResult>('clearCandidates', [revision]);
      if (signal.aborted) return;
      state.status = res.failed ? 'candidate' : 'all';
      ui.toast(fillTemplate(t.stickersClearResult, { deleted: res.deleted, missing: res.missing, failed: res.failed }),
        res.failed ? 'bad' : undefined);
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
    } finally {
      busy = false;
      lock.dispose();
    }
  }

  async function runPrune() {
    if (busy || signal.aborted || !data.missingCount) return;
    const { revision, missingCount } = data;
    const ok = await confirmChange(ctx, {
      title: t.stickersPrune,
      body: fillTemplate(t.stickersPruneHelp, { count: missingCount }),
      danger: true,
    });
    if (!ok || signal.aborted) return;
    busy = true;
    const lock = ui.disable(scanBtn, refreshBtn, pruneBtn);
    try {
      const res = await ctx.invoke<{ removed: number; total: number; revision: string }>('pruneMissing', [revision]);
      if (signal.aborted) return;
      if (state.status === 'missing') state.status = 'all';
      ui.toast(fillTemplate(t.stickersPruneDone, { removed: res.removed }));
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
    } finally {
      busy = false;
      lock.dispose();
    }
  }

  function renderFolderSelect() {
    const opts: Array<{ value: string; label: string }> = [
      { value: '', label: `${t.stickersFolderAll} (${data.total})` },
    ];
    if (data.hasRootFiles) {
      const subTotal = data.folders.reduce((n, f) => n + f.count, 0);
      opts.push({ value: '.', label: `${t.stickersFolderRoot} (${Math.max(0, data.total - subTotal)})` });
    }
    for (const f of data.folders) {
      opts.push({ value: f.name, label: `${f.name} (${f.count})` });
    }
    if (state.folder && !opts.some(o => o.value === state.folder)) {
      opts.push({ value: state.folder, label: state.folder });
    }
    folderSelect.replaceChildren(...opts.map(o => {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      return opt;
    }));
    folderSelect.value = state.folder;

    const activeFolder = state.folder && state.folder !== '.'
      ? data.folders.find(f => f.name === state.folder)
      : undefined;
    if (activeFolder && activeFolder.description) {
      folderCaptionStrip.hidden = false;
      folderCaptionText.textContent = `${activeFolder.name} · ${activeFolder.description}`;
    } else {
      folderCaptionStrip.hidden = true;
      folderCaptionText.textContent = '';
    }

    const st = data.stealerStats;
    if (state.status === 'candidate' && st) {
      const rejected = st.rejectedSize + st.rejectedExif + st.rejectedShape + st.rejectedDup + st.rateLimited;
      stealerStatsStrip.hidden = false;
      stealerStatsStrip.textContent = fillTemplate(t.stickersStealStatsLine, {
        observed: st.observed,
        waiting: st.waiting,
        downloaded: st.downloaded,
        rejected,
      });
      stealerStatsStrip.title = fillTemplate(t.stickersStealStatsTip, {
        dup: st.rejectedDup,
        size: st.rejectedSize,
        exif: st.rejectedExif,
        shape: st.rejectedShape,
        rate: st.rateLimited,
      });
    } else {
      stealerStatsStrip.hidden = true;
    }
  }

  function openFolderManager(focusFolder?: string) {
    activeDrawer?.dispose();
    let drawerClosed = false;

    const body = ui.h('div', 'un-qqm-drawer');

    // 新建目录区
    const createSec = ui.h('div', 'un-qqm-drawer-sec');
    createSec.append(ui.h('div', 'un-qqm-field-label', t.stickersFolderCreateTitle));
    const createRow = ui.h('div', 'un-qqm-folder-create-row');
    const nameInput = ui.input({ placeholder: t.stickersFolderNamePlaceholder });
    nameInput.setAttribute('aria-label', t.stickersFolderNamePlaceholder);
    nameInput.maxLength = 24;
    const descInput = ui.input({ placeholder: t.stickersFolderDescPlaceholder });
    descInput.setAttribute('aria-label', t.stickersFolderDescPlaceholder);
    descInput.maxLength = 80;
    const createBtn = qqmBtn(ctx, t.stickersFolderCreateBtn, 'nori-sprout-plus', {
      variant: 'primary',
      size: 'sm',
      onClick: () => void submitCreate(),
    });
    createRow.append(nameInput, descInput, createBtn);
    createSec.append(createRow);

    // 已有目录列表
    const listSec = ui.h('div', 'un-qqm-drawer-sec');
    listSec.append(ui.h('div', 'un-qqm-field-label', t.stickersFolderListTitle));
    const listWrap = ui.h('div', 'un-qqm-folder-list');
    listSec.append(listWrap);

    function renderFolderRows(folders: readonly FolderInfo[]) {
      if (!folders.length) {
        listWrap.replaceChildren(ui.h('span', 'un-qqm-chip-empty', t.stickersFolderEmptyList));
        return;
      }
      const rows = folders.map(f => {
        const row = ui.h('div', 'un-qqm-folder-row');
        const head = ui.h('div', 'un-qqm-folder-row-head');
        const ident = ui.h('span', 'un-qqm-folder-row-name');
        ident.append(svgIcon(doc, 'nori-mail-folder', 13, 'un-qqm-icon'), ui.h('span', null, f.name));
        head.append(ident, ui.h('span', 'un-qqm-chip un-qqm-tabular', String(f.count)));

        const editRow = ui.h('div', 'un-qqm-folder-row-edit');
        let baseline = f.description ?? '';
        const input = ui.input({
          value: baseline,
          placeholder: t.stickersFolderDescPlaceholder,
          onInput: () => { saveMetaBtn.disabled = input.value.trim() === baseline.trim(); },
          onCommit: () => { if (!saveMetaBtn.disabled) void submitMeta(); },
        });
        input.setAttribute('aria-label', `${t.stickersFolderDescPlaceholder} · ${f.name}`);
        input.defaultValue = baseline;
        input.maxLength = 80;
        const saveMetaBtn = qqmBtn(ctx, t.stickersFolderSaveBtn, 'nori-bloom-check', {
          size: 'sm',
          onClick: () => void submitMeta(),
        });
        saveMetaBtn.disabled = true;

        async function submitMeta() {
          if (busy || drawerClosed || signal.aborted) return;
          busy = true;
          const lock = ui.disable(input, saveMetaBtn);
          try {
            const res = await ctx.invoke<{ folder: FolderInfo; revision: string }>('saveFolderMeta', [f.name, input.value]);
            if (signal.aborted) return;
            data.revision = res.revision;
            baseline = res.folder.description;
            input.value = input.defaultValue = baseline;
            ui.toast(t.stickersFolderMetaSaved);
            await fetchList(state.page);
          } catch (e) {
            if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
          } finally {
            busy = false;
            lock.dispose();
            saveMetaBtn.disabled = input.value.trim() === baseline.trim();
          }
        }

        editRow.append(input, saveMetaBtn);
        row.append(head, editRow);
        if (focusFolder && f.name === focusFolder) {
          ctx.timeout(() => { if (!drawerClosed && input.isConnected) input.focus(); }, 60);
        }
        return row;
      });
      listWrap.replaceChildren(...rows);
    }

    async function submitCreate() {
      const name = nameInput.value.trim();
      if (!name || busy || drawerClosed || signal.aborted) return;
      busy = true;
      const lock = ui.disable(nameInput, descInput, createBtn);
      try {
        const res = await ctx.invoke<{ folder: FolderInfo; revision: string }>('createFolder', [name, descInput.value]);
        if (signal.aborted) return;
        data.revision = res.revision;
        nameInput.value = '';
        descInput.value = '';
        ui.toast(fillTemplate(t.stickersFolderCreated, { name: res.folder.name }));
        await fetchList(state.page);
        if (!drawerClosed) renderFolderRows(data.folders);
      } catch (e) {
        if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, 'bad');
      } finally {
        busy = false;
        lock.dispose();
      }
    }

    nameInput.addEventListener('keydown', ev => {
      if (!ev.isComposing && ev.key === 'Enter') { ev.preventDefault(); void submitCreate(); }
    }, { signal });
    descInput.addEventListener('keydown', ev => {
      if (!ev.isComposing && ev.key === 'Enter') { ev.preventDefault(); void submitCreate(); }
    }, { signal });

    renderFolderRows(data.folders);
    body.append(createSec, listSec);
    editorDirty = () => !!(nameInput.value.trim() || descInput.value.trim()) ||
      Array.from(listWrap.querySelectorAll('input')).some(input => input.value.trim() !== input.defaultValue.trim());
    activeDrawer = panelDrawer(ctx, t.stickersFolderManageTitle, body, () => {
      drawerClosed = true;
      editorDirty = undefined;
    });
  }

  function renderStatusSeg() {
    const items: Array<{ id: typeof state.status; label: string; count?: number }> = [
      { id: 'all', label: t.stickersStatusAll, count: data.total },
      { id: 'mood', label: t.stickersStatusMood, count: data.taggedMoodCount },
      { id: 'untagged', label: t.stickersStatusUntagged, count: data.untaggedCount },
    ];
    if (data.candidateCount > 0 || state.status === 'candidate') {
      items.push({ id: 'candidate', label: t.stickersStatusCandidate, count: data.candidateCount });
    }
    if (data.blockedCount > 0 || state.status === 'blocked') {
      items.push({ id: 'blocked', label: t.stickersStatusBlocked, count: data.blockedCount });
    }
    if (data.trashCount > 0 || state.status === 'trash') {
      items.push({ id: 'trash', label: t.stickersStatusTrash, count: data.trashCount });
    }
    if (data.missingCount > 0 || state.status === 'missing') {
      items.push({ id: 'missing', label: t.stickersStatusMissing, count: data.missingCount });
    }
    renderAutoTagState(data.autoTagStatus);
    replaceChoices(statusSeg, ...items.map(entry => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.dataset.choice = entry.id;
      b.className = 'un-qqm-seg-btn';
      b.setAttribute('aria-pressed', String(state.status === entry.id));
      b.append(ui.h('span', null, entry.label));
      if (entry.count !== undefined) {
        const cls = entry.id === 'candidate' && entry.count > 0
          ? 'un-qqm-tag-cnt is-candidate-alert'
          : 'un-qqm-tag-cnt';
        b.append(ui.h('span', cls, String(entry.count)));
      }
      b.addEventListener('click', () => {
        if (state.status === entry.id&&!galleryCard.inert) return;
        onlySelected = false;
        state.status = entry.id;
        void fetchList(0);
      }, { signal });
      return b;
    }));
  }

  function renderTagFilters() {
    filterCard.note.textContent = [...state.tags].join(' / ');
    const moodHead = ui.h('div', 'un-qqm-tag-group-head');
    const moodLabel = ui.h('span', 'un-qqm-tag-group-label');
    moodLabel.append(svgIcon(doc, 'nori-smile', 14, 'un-qqm-icon'), ui.h('span', null, t.stickersMoodGroup));
    const filterCtrls = ui.h('div', 'un-qqm-actions');
    if (state.tags.size >= 2) {
      filterCtrls.append(qqmBtn(ctx, state.match === 'all' ? t.stickersMatchAll : t.stickersMatchAny, undefined, {
        size: 'sm',
        onClick: () => {
          state.match = state.match === 'all' ? 'any' : 'all';
          onlySelected = false;
          void fetchList(0);
        },
      }));
    }
    if (hasActiveFilters()) {
      filterCtrls.append(qqmBtn(ctx, t.stickersClearFilters, 'nori-ink-cross', {
        size: 'sm',
        onClick: clearFilters,
      }));
    }
    moodHead.append(moodLabel, filterCtrls);

    const moodCloud = ui.h('div', 'un-qqm-tag-cloud');
    for (const mood of data.moods) {
      const cnt = data.moodCounts[mood] ?? 0;
      const active = state.tags.has(mood);
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `un-qqm-tag-btn is-mood${cnt === 0 ? ' is-zero' : ''}`;
      b.dataset.choice = mood;
      b.setAttribute('aria-pressed', String(active));
      b.append(ui.h('span', null, mood), ui.h('span', 'un-qqm-tag-cnt', String(cnt)));
      b.addEventListener('click', () => {
        onlySelected = false;
        if (state.tags.has(mood)) state.tags.delete(mood);
        else state.tags.add(mood);
        void fetchList(0);
      }, { signal });
      moodCloud.append(b);
    }
    replaceChoices(moodGroup, moodHead, moodCloud);

    if (data.customTagCounts.length === 0) {
      customGroup.hidden = true;
      customGroup.replaceChildren();
      return;
    }
    customGroup.hidden = false;
    const customHead = ui.h('div', 'un-qqm-tag-group-head');
    const customLabel = ui.h('span', 'un-qqm-tag-group-label');
    customLabel.append(
      svgIcon(doc, 'nori-tag', 14, 'un-qqm-icon'),
      ui.h('span', null, `${t.stickersCustomGroup} · ${data.customTagCounts.length}`),
    );
    customHead.append(customLabel);
    const MAX_PREVIEW = 24;
    if (data.customTagCounts.length > MAX_PREVIEW) {
      customHead.append(qqmBtn(
        ctx,
        state.expandCustom ? t.stickersShowLessTags : fillTemplate(t.stickersShowMoreTags, { count: data.customTagCounts.length }),
        undefined,
        {
          size: 'sm',
          onClick: () => {
            state.expandCustom = !state.expandCustom;
            renderTagFilters();
          },
        },
      ));
    }

    const visibleCustom = state.expandCustom
      ? data.customTagCounts
      : data.customTagCounts.filter((entry, idx) => idx < MAX_PREVIEW || state.tags.has(entry.tag));

    const customCloud = ui.h('div', 'un-qqm-tag-cloud');
    for (const entry of visibleCustom) {
      const active = state.tags.has(entry.tag);
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'un-qqm-tag-btn is-custom';
      b.dataset.choice = entry.tag;
      b.setAttribute('aria-pressed', String(active));
      b.append(ui.h('span', null, entry.tag), ui.h('span', 'un-qqm-tag-cnt', String(entry.count)));
      b.addEventListener('click', () => {
        onlySelected = false;
        if (state.tags.has(entry.tag)) state.tags.delete(entry.tag);
        else state.tags.add(entry.tag);
        void fetchList(0);
      }, { signal });
      customCloud.append(b);
    }
    replaceChoices(customGroup, customHead, customCloud);
  }

  function renderGrid() {
    if (data.items.length === 0) {
      const empty = ui.h('div', 'un-qqm-empty');
      empty.append(
        svgIcon(doc, 'nori-moon-frame', 24, 'un-qqm-icon'),
        ui.h('span', null, data.total === 0 ? t.stickersEmpty : t.stickersNoMatches),
      );
      if (data.total > 0 && hasActiveFilters()) {
        empty.append(qqmBtn(ctx, t.stickersClearFilters, 'nori-ink-cross', { size: 'sm', onClick: clearFilters }));
      }
      gridHost.replaceChildren(empty);
      return;
    }

    const grid = ui.h('div', 'un-qqm-grid');
    for (const item of data.items) {
      const card = doc.createElement('button');
      card.type = 'button';
      card.className = `un-qqm-sticker-card${item.missing ? ' is-missing' : ''}`;
      card.dataset.choice = item.sha256;
      card.dataset.record = item.sha256;
      card.setAttribute('aria-label', `${t.stickersEdit} · ${item.file}`);
      card.addEventListener('click', () => openEditor(item), { signal });

      const thumbBox = ui.h('div', 'un-qqm-thumb-box');
      thumbBox.dataset.sha = item.sha256;
      thumbBox.dataset.name = item.name;
      const cached = thumbMap.get(item.sha256);
      if (cached && !item.missing) {
        const img = doc.createElement('img');
        img.className = 'un-qqm-thumb-img';
        img.src = cached;
        img.alt = item.name;
        img.loading = 'lazy';
        img.decoding = 'async';
        thumbBox.append(img);
      } else {
        const ph = ui.h('span', 'un-qqm-thumb-placeholder');
        ph.append(svgIcon(doc, item.missing ? 'nori-shield-alert' : 'nori-moon-frame', 24, 'un-qqm-icon'));
        thumbBox.append(ph);
      }

      if (item.folder && state.folder === '') {
        const fb = ui.h('span', 'un-qqm-folder-badge');
        fb.title = item.folder;
        fb.append(svgIcon(doc, 'nori-mail-folder', 11, 'un-qqm-icon'), ui.h('span', null, item.folder));
        thumbBox.append(fb);
      }
      if (item.cues.length > 0 && !item.missing) {
        const cb = ui.h('span', 'un-qqm-cues-badge', t.stickersCuesBadge);
        cb.title = item.cues.join(', ');
        thumbBox.append(cb);
      }
      if (item.missing) {
        const mb = ui.h('span', 'un-qqm-missing-badge');
        mb.append(svgIcon(doc, 'nori-shield-alert', 11, 'un-qqm-icon'), ui.h('span', null, t.stickersMissingBadge));
        thumbBox.append(mb);
      }

      const nameEl = ui.h('div', 'un-qqm-card-name', item.name);
      nameEl.title = item.file;

      const tagsEl = ui.h('div', 'un-qqm-card-tags');
      if (item.tags.length === 0) {
        tagsEl.append(ui.h('span', 'un-qqm-mini-tag is-untagged', t.stickersUntagged));
      } else {
        const ordered = [
          ...item.tags.filter(tag => moodSet.has(tag)),
          ...item.tags.filter(tag => !moodSet.has(tag)),
        ];
        const MAX_CARD_TAGS = 5;
        for (const tag of ordered.slice(0, MAX_CARD_TAGS)) {
          tagsEl.append(ui.h('span', `un-qqm-mini-tag ${moodSet.has(tag) ? 'is-mood' : 'is-custom'}`, tag));
        }
        if (ordered.length > MAX_CARD_TAGS) {
          tagsEl.append(ui.h('span', 'un-qqm-mini-tag un-qqm-tabular', `+${ordered.length - MAX_CARD_TAGS}`));
        }
      }

      card.append(thumbBox, nameEl, tagsEl);
      const tile = ui.h('div', 'un-qqm-tile');
      const pick = ui.h('label', 'un-qqm-pick');
      const box = ui.h('input');
      box.type = 'checkbox';
      box.value = item.file;
      box.dataset.choice = `pick:${item.file}`;
      box.setAttribute('aria-label', item.file);
      box.checked = selected.has(item.file);
      box.disabled = batchBusy || aiStarting || !!data.autoTagStatus?.running;
      box.addEventListener('click', e => {
        const a = data.matches.indexOf(anchor);
        const b = data.matches.indexOf(item.file);
        const range = e.shiftKey && a >= 0 && b >= 0;
        choose(range ? data.matches.slice(Math.min(a, b), Math.max(a, b) + 1) : [item.file], box.checked);
        if (!range) anchor = item.file;
      }, { signal });
      pick.append(box);
      tile.append(card, pick);
      const outcome = outcomeByFile.get(item.file);
      if (outcome) {
        const badge = ui.h('span', 'un-qqm-outcome', outcomeLabels[outcome]);
        badge.dataset.state = outcome;
        thumbBox.append(badge);
      }
      grid.append(tile);
    }
    replaceChoices(gridHost, grid);
  }

  function render() {
    const target = folderTarget.value;
    folderTarget.replaceChildren(...['', ...data.folders.map(f => f.name).filter(f => f !== '_stolen' && !f.startsWith('_stolen/'))]
      .map(name => {
        const option = ui.h('option', null, name || t.stickersFolderRoot);
        option.value = name;
        return option;
      }));
    if (Array.from(folderTarget.options).some(opt => opt.value === target)) folderTarget.value = target;
    pruneBtn.hidden = data.missingCount === 0;
    syncSettingsUi();
    renderFolderSelect();
    renderStatusSeg();
    renderTagFilters();
    renderGrid();

    const showPager = data.filtered > 0;
    pager.hidden = !showPager;
    pageInfo.textContent = `${data.filtered} / ${data.total}` + (data.pages > 1 ? ` · ${data.page + 1} / ${data.pages}` : '');
    prevBtn.hidden = nextBtn.hidden = data.pages < 2;
    prevBtn.disabled = data.page <= 0;
    nextBtn.disabled = data.page + 1 >= data.pages;
  }

  function openEditor(item: StickerViewItem) {
    activeDrawer?.dispose();
    let drawerClosed = false;
    let taggingThis = false;

    const { maxTags, maxTagChars } = data.limits;
    const draftTags = [...item.tags];
    const body = ui.h('div', 'un-qqm-drawer');

    // 预览头
    const hero = ui.h('div', 'un-qqm-drawer-hero');
    const previewBox = ui.h('div', 'un-qqm-drawer-thumb');
    const cachedUrl = thumbMap.get(item.sha256);
    if (cachedUrl && !item.missing) {
      const img = doc.createElement('img');
      img.className = 'un-qqm-thumb-img';
      img.src = cachedUrl;
      img.alt = item.name;
      previewBox.append(img);
    } else {
      previewBox.append(svgIcon(doc, item.missing ? 'nori-shield-alert' : 'nori-moon-frame', 24, 'un-qqm-icon'));
    }
    const metaCol = ui.h('div', 'un-qqm-drawer-meta-col');
    metaCol.append(
      ui.h('div', 'un-qqm-drawer-path', item.file),
      ui.h('div', 'un-qqm-drawer-sub', `${item.mime.replace('image/', '').toUpperCase()} · ${formatBytes(item.size)} · ${item.folder || t.stickersFolderRoot}`),
    );
    if (item.missing) metaCol.append(makeChip(t.stickersMissingBadge, 'warn'));
    hero.append(previewBox, metaCol);

    // 抽屉内单图 AI 识图状态条（平时隐藏，点击 AI 重识时不关窗口并在原地展示进度与结果）
    const drawerAiBox = ui.h('div', 'un-qqm-drawer-ai-status');
    drawerAiBox.setAttribute('role', 'status');
    drawerAiBox.setAttribute('aria-live', 'polite');
    drawerAiBox.hidden = true;
    const drawerAiRow = ui.h('div', 'un-qqm-ai-banner-ident');
    const drawerAiDot = ui.h('span', 'un-qqm-pulse-dot');
    const drawerAiMsg = ui.h('span', 'un-qqm-ai-banner-title');
    drawerAiRow.append(drawerAiDot, drawerAiMsg);
    const drawerAiTrack = ui.h('div', 'un-qqm-progress-track');
    const drawerAiFill = ui.h('div', 'un-qqm-progress-fill is-indeterminate');
    drawerAiTrack.append(drawerAiFill);
    drawerAiBox.append(drawerAiRow, drawerAiTrack);

    const tagCounter = ui.h('span', 'un-qqm-chip un-qqm-tabular');
    tagCounter.setAttribute('role', 'status');

    // 1. 情绪词多选区
    const moodSec = ui.h('div', 'un-qqm-drawer-sec');
    const moodTitle = ui.h('h4', 'un-qqm-drawer-sec-title');
    moodTitle.append(svgIcon(doc, 'nori-smile', 14, 'un-qqm-icon'), ui.h('span', null, t.stickersMoodGroup));
    const moodCloud = ui.h('div', 'un-qqm-tag-cloud');
    moodSec.append(moodTitle, moodCloud);

    // 2. 自定义 Tag 编辑区
    const customSec = ui.h('div', 'un-qqm-drawer-sec');
    const customTitle = ui.h('h4', 'un-qqm-drawer-sec-title');
    customTitle.append(svgIcon(doc, 'nori-tag', 14, 'un-qqm-icon'), ui.h('span', null, t.stickersCustomGroup));
    const selectedCustomCloud = ui.h('div', 'un-qqm-tag-cloud');

    const inputRow = ui.h('div', 'un-qqm-custom-input-row');
    const customInput = ui.input({
      placeholder: t.stickersCustomPlaceholder,
      onInput: () => renderSuggestions(),
    });
    customInput.setAttribute('aria-label', t.stickersCustomPlaceholder);
    const addBtn = qqmBtn(ctx, t.stickersAddTag, 'nori-sprout-plus', {
      size: 'sm',
      onClick: () => commitInputTags(),
    });
    inputRow.append(customInput, addBtn);

    const suggestWrap = ui.h('div', 'un-qqm-drawer-sec');
    const suggestCloud = ui.h('div', 'un-qqm-tag-cloud');
    suggestWrap.append(ui.h('p', 'un-qqm-drawer-hint', t.stickersSuggestions), suggestCloud);
    customSec.append(customTitle, selectedCustomCloud, inputRow, suggestWrap);

    // 3. 目录归属、画面描述、禁发场合、语气与 cues 编辑区
    const folderMoveSelect = ui.select({ cls: 'un-qqm-drawer-folder-select' });
    const folderMoveOpts: Array<{ value: string; label: string }> = [
      { value: '', label: t.stickersFolderRoot },
      ...data.folders
        .filter(f => f.name !== '_stolen')
        .map(f => ({ value: f.name, label: f.description ? `${f.name} · ${f.description}` : f.name })),
    ];
    if (item.folder && item.folder !== '_stolen' && !folderMoveOpts.some(o => o.value === item.folder)) {
      folderMoveOpts.push({ value: item.folder, label: item.folder });
    }
    folderMoveSelect.replaceChildren(...folderMoveOpts.map(o => {
      const opt = doc.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      return opt;
    }));
    const initialMoveFolder = item.status === 'library'
      ? (item.folder === '_stolen' ? '' : item.folder)
      : (item.folder && item.folder !== '_stolen'
        ? item.folder
        : (state.folder && state.folder !== '.' && state.folder !== '_stolen' ? state.folder : ''));
    folderMoveSelect.value = initialMoveFolder;
    folderMoveSelect.setAttribute('aria-label', item.status === 'library' ? t.stickersFolderField : t.stickersPromoteFolderField);

    const descInput = ui.input({
      value: item.desc ?? '',
      placeholder: t.stickersDescPlaceholder,
    });
    descInput.setAttribute('aria-label', t.stickersDescTitle);
    const avoidInput = ui.input({
      value: item.avoid ?? '',
      placeholder: t.stickersAvoidPlaceholder,
    });
    avoidInput.setAttribute('aria-label', t.stickersAvoidTitle);
    let draftTone: StickerTone = item.tone ?? 'neutral';
    const toneSeg = ui.segmented([
      { value: 'cute', label: t.stickersToneCute },
      { value: 'neutral', label: t.stickersToneNeutral },
      { value: 'fierce', label: t.stickersToneFierce },
      { value: 'rude', label: t.stickersToneRude },
    ], {
      value: draftTone,
      size: 'sm',
      onSelect: v => { draftTone = v as StickerTone; },
    });
    let draftPinned = item.pinned === true;
    const pinnedCb = ui.checkbox(t.stickersPinnedLabel, {
      checked: draftPinned,
      onChange: v => { draftPinned = v; },
    });
    const metaSec = ui.h('div', 'un-qqm-drawer-sec');
    metaSec.append(
      ui.h('div', 'un-qqm-field-label', item.status === 'library' ? t.stickersFolderField : t.stickersPromoteFolderField),
      folderMoveSelect,
      ui.h('div', 'un-qqm-field-label', t.stickersDescTitle),
      descInput,
      ui.h('div', 'un-qqm-field-label', t.stickersAvoidTitle),
      avoidInput,
      ui.h('div', 'un-qqm-field-label', t.stickersToneTitle),
      toneSeg.el,
      pinnedCb.el,
    );

    const cuesFold = ui.h('details', 'un-qqm-drawer-fold');
    cuesFold.open = item.cues.length > 0;
    const cuesInput = ui.input({
      value: item.cues.join(', '),
      placeholder: t.stickersCuesPlaceholder,
    });
    cuesInput.setAttribute('aria-label', t.stickersCuesTitle);
    cuesFold.append(ui.h('summary', null, t.stickersCuesTitle), cuesInput);

    // 4. 保存与生命周期操作栏
    const actions = ui.actions();
    actions.classList.add('un-qqm-editor-actions');
    const aiSingleBtn = qqmBtn(ctx, t.stickersAiTagSingle, 'nori-star-lens', {
      size: 'sm',
      onClick: () => void runSingleAiTag(),
    });
    aiSingleBtn.disabled = data.autoTagAvailable === false || data.autoTagStatus?.running === true || item.missing;
    aiSingleBtn.title = data.autoTagAvailable === false ? (data.autoTagReason || '') : '';
    const drawerNeedVisionNote = data.autoTagAvailable === false
      ? ui.h(
        'p',
        'un-qqm-desc',
        data.mode === 'standard' ? t.stickersDrawerNeedVisionHint : (data.autoTagReason || t.stickersDrawerNeedVisionHint),
      )
      : null;
    const saveBtn = qqmBtn(ctx, t.stickersSave, 'nori-pencil', {
      variant: 'primary',
      onClick: () => void submitSave(),
    });
    actions.append(tagCounter, aiSingleBtn);
    if (item.status === 'candidate' || item.status === 'blocked' || item.status === 'trash') {
      const promoteBtn = qqmBtn(ctx, item.status === 'candidate' ? t.stickersPromoteBtn : t.stickersRestoreBtn, 'nori-bloom-check', {
        size: 'sm',
        onClick: () => void runStatusOp('promote'),
      });
      actions.append(promoteBtn);
    }
    if (item.status !== 'blocked') {
      const blockBtn = qqmBtn(ctx, t.stickersBlockBtn, 'nori-ink-cross', {
        variant: 'danger',
        size: 'sm',
        onClick: () => void runStatusOp('block'),
      });
      actions.append(blockBtn);
    }
    actions.append(saveBtn);

    if (drawerNeedVisionNote) body.append(hero, drawerAiBox, moodSec, customSec, metaSec, cuesFold, drawerNeedVisionNote, actions);
    else body.append(hero, drawerAiBox, moodSec, customSec, metaSec, cuesFold, actions);

    function lockEditor() {
      const active = doc.activeElement;
      const lock = ui.disable(...body.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,button,select'));
      return { dispose() {
        lock.dispose();
        if (!signal.aborted && !drawerClosed && active instanceof HTMLElement && body.contains(active)
          && doc.activeElement?.matches('body')) active.focus({ preventScroll: true });
      } };
    }

    function toggleTag(tag: string) {
      if (taggingThis) return;
      const idx = draftTags.indexOf(tag);
      if (idx >= 0) {
        draftTags.splice(idx, 1);
      } else {
        if (draftTags.length >= maxTags) {
          ui.toast(fillTemplate(t.stickersTagCount, { count: draftTags.length, max: maxTags }), 'bad');
          return;
        }
        draftTags.push(tag);
      }
      renderDraft();
    }

    function commitInputTags() {
      if (taggingThis) return;
      const pieces = customInput.value.split(/[,，]/).map(s => s.trim().normalize('NFC')).filter(Boolean);
      if (!pieces.length) {customInput.value='';return;}
      const rejected:string[]=[];
      for (const raw of pieces) {
        if ([...raw].length > maxTagChars) {
          ui.toast(`${raw.slice(0, 12)}… (> ${maxTagChars})`, 'bad');
          rejected.push(raw);
          continue;
        }
        if (draftTags.includes(raw)) continue;
        if (draftTags.length >= maxTags) {
          if(!rejected.length)ui.toast(fillTemplate(t.stickersTagCount, { count: draftTags.length, max: maxTags }), 'bad');
          rejected.push(raw);
          continue;
        }
        draftTags.push(raw);
      }
      customInput.value = rejected.join(', ');
      renderDraft();
      customInput.focus();
    }

    customInput.addEventListener('keydown', ev => {
      if (ev.isComposing) return;
      if (ev.key === 'Enter' || ev.key === ',' || ev.key === '，') {
        ev.preventDefault();
        commitInputTags();
      }
    }, { signal });

    function renderSuggestions() {
      const q = customInput.value.trim().toLowerCase();
      const candidates = data.customTagCounts
        .filter(c => !draftTags.includes(c.tag) && (!q || c.tag.toLowerCase().includes(q)))
        .slice(0, 20);
      suggestWrap.hidden = candidates.length === 0;
      suggestCloud.replaceChildren(...candidates.map(c => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'un-qqm-tag-btn is-custom';
        b.append(svgIcon(doc, 'nori-sprout-plus', 11, 'un-qqm-icon'), ui.h('span', null, c.tag));
        b.addEventListener('click', () => { toggleTag(c.tag); customInput.focus(); }, { signal });
        return b;
      }));
    }

    function renderDraft() {
      tagCounter.textContent = fillTemplate(t.stickersTagCount, { count: draftTags.length, max: maxTags });
      replaceChoices(moodCloud, ...data.moods.map(mood => {
        const selected = draftTags.includes(mood);
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'un-qqm-tag-btn is-mood';
        b.dataset.choice = mood;
        b.setAttribute('aria-pressed', String(selected));
        b.textContent = mood;
        b.addEventListener('click', () => toggleTag(mood), { signal });
        return b;
      }));

      const customSelected = draftTags.filter(tag => !moodSet.has(tag));
      selectedCustomCloud.hidden = customSelected.length === 0;
      selectedCustomCloud.replaceChildren(...customSelected.map(tag => {
        const pill = ui.h('span', 'un-qqm-draft-tag');
        pill.append(ui.h('span', null, tag));
        const rm = doc.createElement('button');
        rm.type = 'button';
        rm.className = 'un-qqm-draft-remove';
        rm.setAttribute('aria-label', `${t.removeItem} · ${tag}`);
        rm.append(svgIcon(doc, 'nori-ink-cross', 11, 'un-qqm-icon'));
        rm.addEventListener('click', () => { toggleTag(tag); customInput.focus(); }, { signal });
        pill.append(rm);
        return pill;
      }));
      renderSuggestions();
    }

    function setDrawerAiBanner(kind: 'running' | 'done' | 'error' | 'hidden', text = '') {
      drawerAiBox.hidden = kind === 'hidden';
      drawerAiBox.classList.toggle('is-running', kind === 'running');
      drawerAiBox.classList.toggle('is-done', kind === 'done');
      drawerAiBox.classList.toggle('is-error', kind === 'error');
      drawerAiTrack.hidden = kind !== 'running';
      drawerAiMsg.textContent = text;
    }

    function setSingleBtnLabel(text: string) {
      const span = aiSingleBtn.querySelector('span');
      if (span) span.textContent = text;
    }

    async function runSingleAiTag() {
      if (busy || taggingThis || signal.aborted) return;
      if((customInput.value.trim()||metadata()!==savedMetadata)&&
        !await confirmChange(ctx,{title:t.stickersAiTagSingle,body:t.replaceDraft}))return;
      if(signal.aborted||drawerClosed)return;
      if (data.autoTagAvailable === false) {
        ui.toast(data.autoTagReason || t.stickersLoadError, 'bad');
        return;
      }
      taggingThis = true;
      setSingleBtnLabel(t.stickersAiTaggingBtn);
      setDrawerAiBanner('running', t.stickersAiTagSingleRunning);
      const lock = lockEditor();
      const finish = async (st: AutoTagStatus | Error) => {
        try {
          if (signal.aborted || drawerClosed || !body.isConnected) return;
          if (st instanceof Error) throw st;
          if (st.aborted) {
            setDrawerAiBanner('hidden');
            ui.toast(t.stickersAiTagStopped);
            return;
          }
          if (st.lastError) throw new Error(st.lastError);
          const fresh = await ctx.invoke<{ revision: string; item: StickerViewItem | null }>('item', [item.file]);
          if (signal.aborted || drawerClosed || !body.isConnected) return;
          editorRevision = data.revision = fresh.revision;
          if (!fresh.item || fresh.item.status === 'blocked') {
            setDrawerAiBanner('error', t.stickersAiTagSingleBlocked);
            ui.toast(t.stickersAiTagSingleBlocked, 'bad');
            return;
          }
          customInput.value='';
          draftTags.splice(0, draftTags.length, ...fresh.item.tags);
          descInput.value = fresh.item.desc ?? '';
          avoidInput.value = fresh.item.avoid ?? '';
          draftTone = fresh.item.tone ?? 'neutral';
          toneSeg.setValue(draftTone);
          draftPinned = fresh.item.pinned === true;
          pinnedCb.setChecked(draftPinned);
          cuesInput.value = fresh.item.cues.join(', ');
          savedMetadata = metadata();
          if (fresh.item.cues.length > 0) cuesFold.open = true;
          renderDraft();
          setDrawerAiBanner('done', t.stickersAiTagSingleDone);
          ui.toast(t.stickersAiTagSingleDone);
        } catch (e) {
          if (signal.aborted || drawerClosed) return;
          const msg = e instanceof Error ? e.message : t.stickersLoadError;
          setDrawerAiBanner('error', msg);
          ui.toast(msg, 'bad');
        } finally {
          taggingThis = false;
          lock.dispose();
          if (!signal.aborted && !drawerClosed) {
            setSingleBtnLabel(t.stickersAiTagSingle);
            aiSingleBtn.disabled = data.autoTagAvailable === false || data.autoTagStatus?.running === true || item.missing;
          }
        }
      };

      try {
        const st = await ctx.invoke<AutoTagStatus>('autoTagStart', [{ mode: 'single', file: item.file, overwrite: true }]);
        if (signal.aborted || drawerClosed) {
          lock.dispose();
          if (!signal.aborted) renderAutoTagState(st);
          return;
        }
        data.autoTagStatus = st;
        if (st.running && st.mode !== 'single') {
          await finish(new Error(t.stickersAiTagBusy));
        } else if (st.running) {
          onSingleDone = result => { void finish(result); };
        } else {
          await finish(st);
        }
        if (!signal.aborted) renderAutoTagState(st);
      } catch (e) {
        await finish(e instanceof Error ? e : new Error(t.stickersSaveError));
      }
    }

    async function runStatusOp(op: 'promote' | 'block') {
      if (busy || taggingThis || signal.aborted) return;
      if(customInput.value.trim())commitInputTags();
      if(customInput.value.trim())return;
      const dirty=metadata()!==savedMetadata;
      if(dirty&&!await confirmChange(ctx,{title:t.stickersSave,
        body:`${t.stickersSave} → ${op==='block'?t.stickersBlockBtn:item.status==='blocked'?t.stickersRestoreBtn:t.stickersPromoteBtn}`}))return;
      if(signal.aborted||drawerClosed)return;
      busy = true;
      const lock = lockEditor();
      try {
        if(dirty)await saveMetadata();
        if(signal.aborted||drawerClosed)return;
        if (op === 'promote') {
          await ctx.invoke('promote', [editorRevision, [item.file], folderMoveSelect.value]);
        } else {
          await ctx.invoke('block', [editorRevision, [item.file]]);
        }
        if (signal.aborted) return;
        if (!drawerClosed) activeDrawer?.dispose();
        ui.toast(t.stickersSaved);
        await fetchList(state.page);
      } catch (e) {
        if (!signal.aborted) ui.toast((dirty&&metadata()===savedMetadata?t.metadataSaved+' ':'')+(e instanceof Error ? e.message : t.stickersSaveError), 'bad');
      } finally {
        busy = false;
        lock.dispose();
      }
    }

    async function saveMetadata() {
      const cues = cuesInput.value.split(/[,，]/).map(s => s.trim().normalize('NFC')).filter(Boolean);
        const saved = await ctx.invoke<{ revision: string }>('save', [editorRevision, item.file, {
          tags: draftTags,
          cues,
          desc: descInput.value,
          avoid: avoidInput.value,
          tone: draftTone,
          pinned: draftPinned,
        }]);
        if (signal.aborted) return;
        if (!drawerClosed) {
          editorRevision = data.revision = saved.revision;
          savedMetadata = metadata();
        }
    }

    async function submitSave() {
      if (busy || taggingThis || signal.aborted) return;
      if (customInput.value.trim()) commitInputTags();
      if(customInput.value.trim())return;
      busy = true;
      const lock = lockEditor();
      try {
        if(metadata()!==savedMetadata)await saveMetadata();
        if(signal.aborted||drawerClosed)return;
        const targetFolder = folderMoveSelect.value;
        if (item.status === 'library' && !item.missing && targetFolder !== item.folder) {
          await ctx.invoke('moveSticker', [editorRevision, item.file, targetFolder]);
          if (signal.aborted) return;
        }
        if (!drawerClosed) activeDrawer?.dispose();
        ui.toast(t.stickersSaved);
        await fetchList(state.page);
      } catch (e) {
        if (!signal.aborted) ui.toast((metadata()===savedMetadata?t.metadataSaved+' ':'')+(e instanceof Error ? e.message : t.stickersSaveError), 'bad');
      } finally {
        busy = false;
        lock.dispose();
      }
    }

    const metadata = () => JSON.stringify([draftTags, descInput.value, avoidInput.value, draftTone, draftPinned, cuesInput.value]);
    let savedMetadata = metadata();
    let editorRevision=data.revision;
    editorDirty = () => !!customInput.value.trim() || folderMoveSelect.value !== initialMoveFolder || metadata() !== savedMetadata;
    renderDraft();
    activeDrawer = panelDrawer(ctx, t.stickersEditTitle, body, () => {
      drawerClosed = true;
      editorDirty = undefined;
    });
  }

  ctx.guardLeave(() => (editorDirty?.() || settingsDirty() ? t.stickersLeaveGuard : null));
  render();
  void hydrateThumbs();
}

export default {
  panels: {
    channels: { mount: mountChannels },
    stickers: { mount: mountStickers },
    tuning: { mount: mountTuning },
  },
} satisfies WebUiClientBundle;
