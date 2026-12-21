import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import type zh from '../src/locales/zh.json';
import { svgIcon, type IconId } from './icons.ts';

export function tintChannel(node:HTMLElement,id:string,kind='group'){
  let hash=0;
  for(const ch of `${kind}:${id}`)hash=(Math.imul(hash,31)+ch.codePointAt(0)!)>>>0;
  node.style.setProperty('--q-hue',String([298,152,49,244,347,192,93,269,128,322,29,67][hash%12]));
  node.classList.add('un-qqm-tinted');
}

export function groupCheck(ctx:WebUiPanelContext,t:typeof zh,g:{id:string;name:string;listening?:boolean},
  checked:boolean, saved:boolean, change:()=>void, disabled = false){
  const label=ctx.ui.h('label','un-qqm-check');
  const box=ctx.ui.h('input');
  box.type='checkbox';box.checked=checked;box.dataset.choice=g.id;
  box.disabled=disabled;
  box.onchange=change;
  const name=ctx.ui.h('span',null,g.name===g.id?g.id:`${g.name} · ${g.id}`);
  tintChannel(name,g.id);
  label.append(box,name);
  if(g.listening===false)label.append(ctx.ui.h('small',null,t.notListening));
  if(saved!==checked)label.append(ctx.ui.h('small','un-qqm-change',t.pending));
  return label;
}

export interface FriendItem {
  id: string;
  name: string;
  nickname: string;
  remark: string;
}

export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function fillTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

let disclosureId = 0;

export function disclosure(ctx: WebUiPanelContext, button: HTMLButtonElement, region: HTMLElement, label?: (open: boolean) => void) {
  region.id = `un-qqm-disclosure-${++disclosureId}`;
  button.setAttribute('aria-controls', region.id);
  function expand(open: boolean) {
    button.setAttribute('aria-expanded', String(open));
    label?.(open);
  }
  button.addEventListener('click', () => expand(button.getAttribute('aria-expanded') !== 'true'), { signal: ctx.signal });
  expand(false);
  return expand;
}

/** Keep the first visible record in place on background refreshes. At the
 * top of a list, let new arrivals appear normally. Never scroll a new filter. */
export function rememberReadingPosition(list:HTMLElement) {
  const doc=list.ownerDocument;
  let viewport=list.parentElement;
  while(viewport&&viewport!==doc.scrollingElement&&!/^(auto|scroll)$/.test(getComputedStyle(viewport).overflowY)){
    viewport=viewport.parentElement;
  }
  const scroller=viewport??doc.scrollingElement;
  if(!scroller)return;
  const top=scroller===doc.scrollingElement?0:Math.max(0,scroller.getBoundingClientRect().top);
  const bounds=list.getBoundingClientRect();
  if(bounds.top>=top||bounds.bottom<=top)return;
  const rows=()=>Array.from(list.querySelectorAll<HTMLElement>('[data-record]'));
  const first=rows().find(row=>row.getBoundingClientRect().bottom>top);
  if(!first)return;
  const y=first.getBoundingClientRect().top;
  return ()=>{
    const row=rows().find(n=>n.dataset.record===first.dataset.record);
    if(row)scroller.scrollTop+=row.getBoundingClientRect().top-y;
  };
}

/** 重绘时按业务标识归还焦点，不按可能重名或变化的文案匹配。 */
export function replaceChoices(host: HTMLElement, ...nodes: HTMLElement[]) {
  const active = host.ownerDocument.activeElement;
  const key = active instanceof HTMLElement && host.contains(active) ? active.dataset.choice : undefined;
  host.replaceChildren(...nodes);
  if (key === undefined) return;
  const choices = Array.from(host.querySelectorAll<HTMLElement>('[data-choice]'));
  (choices.find(node => node.dataset.choice === key) ?? choices[0])?.focus();
}

const modal = '[role="dialog"][aria-modal="true"]';

function focusable(node: HTMLElement) {
  if (node.tabIndex < 0 || node.matches(':disabled') || node.closest('[inert]')) return false;
  return node.checkVisibility?.({ visibilityProperty: true })
    ?? (node.getClientRects().length > 0 && !node.closest('details:not([open]) > :not(summary)'));
}

function containFocus(dialog: HTMLElement, title: string, signal: AbortSignal) {
  if (!dialog.hasAttribute('aria-labelledby')) dialog.setAttribute('aria-label', title);
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (event.isComposing || event.repeat)) event.stopPropagation();
    if (event.key !== 'Tab' || event.isComposing) return;
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
      'button,input,textarea,select,summary,a[href],[tabindex="0"]',
    )).filter(focusable);
    if (dialog.ownerDocument.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  }, { signal });
}

export function panelDrawer(ctx: WebUiPanelContext, title: string, body: HTMLElement, onClose?: () => void,
  opener = body.ownerDocument.activeElement) {
  const { root, signal } = ctx;
  const handle = ctx.ui.drawer(title, body);
  const dialog = body.closest<HTMLElement>(modal);
  if (!dialog?.parentElement || signal.aborted) return handle;
  const life = new AbortController();
  containFocus(dialog, title, life.signal);
  // 动态流和图库可能在查看详情期间刷新，原按钮随之被替换。
  const trigger = opener instanceof HTMLElement ? opener : null;
  const key = trigger?.dataset.choice;
  const list = trigger?.closest<HTMLElement>('[data-choice-list]');
  const wasInert = root.inert;
  root.inert = true;
  const first = Array.from(body.querySelectorAll<HTMLElement>('input:enabled,button:enabled,select:enabled,textarea:enabled'))
    .find(focusable);
  (first ?? body).focus({ preventScroll: true });
  const observer = new MutationObserver(() => { if (!dialog.isConnected) close(); });
  observer.observe(dialog.parentElement, { childList: true });
  function close() {
    if (life.signal.aborted) return;
    observer.disconnect();
    life.abort();
    root.inert = wasInert;
    onClose?.();
    if (signal.aborted) return;
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    else if (list?.isConnected && key !== undefined) {
      const choices = Array.from(list.querySelectorAll<HTMLElement>('[data-choice]'));
      (choices.find(node => node.dataset.choice === key) ?? choices[0])?.focus();
    }
  }
  signal.addEventListener('abort', close, { once: true, signal: life.signal });
  return { dispose() { handle.dispose(); close(); } };
}

export async function confirmChange(ctx: WebUiPanelContext, options: Parameters<typeof ctx.ui.confirm>[0]) {
  const doc = ctx.root.ownerDocument;
  const opener = doc.activeElement;
  const answer = ctx.ui.confirm(options);
  const dialog = doc.activeElement?.closest<HTMLElement>(modal);
  if (!dialog || dialog.contains(opener) || ctx.signal.aborted) return answer;
  const life = new AbortController();
  const background=opener?.closest<HTMLElement>(modal)??ctx.root;
  const wasInert = background.inert;
  background.inert = true;
  if (options.body) dialog.setAttribute('aria-description', options.body);
  containFocus(dialog, options.title, life.signal);
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.repeat&&!e.isComposing){
      e.stopPropagation();e.preventDefault();dialog.querySelector('button')?.click();
    }
  },{signal:life.signal});
  dialog.querySelector('button')?.focus();
  try {
    return await answer;
  } finally {
    life.abort();
    background.inert = wasInert;
    if (!ctx.signal.aborted && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }
}

export function revealInput(input: HTMLInputElement) {
  for (let fold = input.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) {
    fold.open = true;
  }
  input.focus();
}

/** 无效输入留在控件里；只有显式输入的整数才能进入配置。 */
export function integerFields(ctx: WebUiPanelContext, sync: () => void, badRange: string) {
  const fields: Array<{ input: HTMLInputElement; valid: () => boolean }> = [];
  function numInput(initial: number, min: number, max: number, onValid: (n: number) => void, error?: (n: number) => string) {
    const input = ctx.ui.input({
      type: 'number', value: String(initial), cls: 'mono un-qqm-num-input',
      onInput: () => {
        if (valid()) onValid(input.valueAsNumber);
        else sync();
      },
    });
    input.min = String(min);
    input.max = String(max);
    input.step = '1';
    input.required = true;
    function valid() {
      const n = input.valueAsNumber;
      input.setCustomValidity('');
      if (!input.validity.valid) return false;
      const underflow = n === 0 && /[1-9]/.test(input.value.split(/e/i)[0]);
      input.setCustomValidity(!Number.isSafeInteger(n) || underflow ? badRange : error?.(n) ?? '');
      return input.validity.valid;
    }
    fields.push({ input, valid });
    return input;
  }
  const invalid = () => {
    for (let i = fields.length - 1; i >= 0; i--) {
      if (!fields[i].input.isConnected) fields.splice(i, 1);
    }
    return fields.find(field => !field.valid())?.input;
  };
  function validate() {
    const first = invalid();
    if (!first) return true;
    revealInput(first);
    first.reportValidity();
    return false;
  }
  return { numInput, invalid, validate };
}

export function isAllowedRemoteUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]');
  } catch {
    return false;
  }
}

export const GROUP_FILTER_THRESHOLD = 10;

export function createGroupFilter(
  ctx: WebUiPanelContext,
  t: Pick<typeof zh, 'tuningGroupFilterPlaceholder' | 'tuningGroupOnlySelected'>,
  onChange: () => void,
) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let query = '';
  let onlySelected = false;
  const bar = ui.h('div', 'un-qqm-group-filter-bar');
  const search = ui.input({
    type: 'search',
    placeholder: t.tuningGroupFilterPlaceholder,
    cls: 'un-qqm-group-filter-input',
    onInput: () => {
      query = search.value.trim().toLowerCase();
      onChange();
    },
  });
  search.setAttribute('aria-label', t.tuningGroupFilterPlaceholder);
  const onlyBtn = doc.createElement('button');
  onlyBtn.type = 'button';
  onlyBtn.className = 'un-qqm-chip-btn';
  onlyBtn.setAttribute('aria-pressed', 'false');
  onlyBtn.textContent = t.tuningGroupOnlySelected;
  onlyBtn.addEventListener('click', () => {
    onlySelected = !onlySelected;
    onlyBtn.classList.toggle('is-active', onlySelected);
    onlyBtn.setAttribute('aria-pressed', String(onlySelected));
    onChange();
  }, { signal });
  bar.append(search, onlyBtn);
  bar.hidden = true;
  return {
    bar,
    apply<G extends { id: string; name: string }>(groups: readonly G[], picked: ReadonlySet<string>) {
      const large = groups.length > GROUP_FILTER_THRESHOLD;
      bar.hidden = !large;
      if (!large) {
        query = '';
        onlySelected = false;
        if (search.value) search.value = '';
        onlyBtn.classList.remove('is-active');
        onlyBtn.setAttribute('aria-pressed', 'false');
        return { items: groups, large: false };
      }
      onlyBtn.textContent = picked.size > 0
        ? `${t.tuningGroupOnlySelected} (${picked.size})`
        : t.tuningGroupOnlySelected;
      const filtered = groups.filter(g => {
        if (onlySelected && !picked.has(g.id)) return false;
        if (query && !g.name.toLowerCase().includes(query) && !g.id.includes(query)) return false;
        return true;
      });
      return { items: filtered, large: true };
    },
  };
}

export function isValidQqId(raw: string): boolean {
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw));
}

export function splitTokenInput(raw: string): string[] {
  return [...new Set(raw.split(/[,，\n]+/).map(s => s.trim()).filter(Boolean))];
}

export function splitIdInput(raw: string): string[] {
  return [...new Set(raw.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean))];
}

export function qqmBtn(
  ctx: WebUiPanelContext,
  label: string,
  icon?: IconId,
  opts: {
    variant?: 'default' | 'primary' | 'danger';
    size?: 'md' | 'sm';
    iconOnly?: boolean;
    ariaLabel?: string;
    title?: string;
    onClick?: () => void;
  } = {},
): HTMLButtonElement {
  const doc = ctx.root.ownerDocument;
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'un-qqm-btn';
  if (opts.variant === 'primary') btn.classList.add('un-qqm-btn-primary');
  if (opts.variant === 'danger') btn.classList.add('un-qqm-btn-danger');
  if (opts.size === 'sm') btn.classList.add('un-qqm-btn-sm');
  if (opts.iconOnly) btn.classList.add('un-qqm-btn-icon');
  if (icon) btn.append(svgIcon(doc, icon, opts.size === 'sm' ? 13 : 14, 'un-qqm-icon'));
  if (!opts.iconOnly) btn.append(ctx.ui.h('span', null, label));
  const a11y = opts.ariaLabel ?? (opts.iconOnly ? label : undefined);
  if (a11y) btn.setAttribute('aria-label', a11y);
  if (opts.title ?? (opts.iconOnly ? label : undefined)) btn.title = opts.title ?? label;
  if (opts.onClick) btn.addEventListener('click', opts.onClick, { signal: ctx.signal });
  return btn;
}

export interface ChipEditorHandle {
  el: HTMLElement;
  getValues(): string[];
  hasPending(): boolean;
  setValues(next: readonly string[], keepPending?: boolean): void;
  commitPending(): boolean;
  setDisabled(disabled: boolean): void;
}

export function createChipEditor(
  ctx: WebUiPanelContext,
  opts: {
    initial: readonly string[];
    placeholder: string;
    addLabel: string;
    removePrefix: string;
    emptyText?: string;
    mono?: boolean;
    splitBySpace?: boolean;
    validate?: (value: string) => string | null;
    onPendingChange?: () => void;
    onChange?: (values: string[]) => void;
  },
): ChipEditorHandle {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let values = [...new Set(opts.initial.map(v => v.trim()).filter(Boolean))];
  let disabled = false;

  const wrap = ui.h('div', 'un-qqm-chip-editor');
  const cloud = ui.h('div', 'un-qqm-chip-cloud');
  const row = ui.h('div', 'un-qqm-custom-input-row');
  const input = ui.input({
    placeholder: opts.placeholder,
    cls: opts.mono ? 'mono' : undefined,
    onInput: opts.onPendingChange,
  });
  input.setAttribute('aria-label', opts.placeholder);
  const addBtn = qqmBtn(ctx, opts.addLabel, 'nori-sprout-plus', {
    size: 'sm',
    onClick: () => { commitPending(); },
  });
  row.append(input, addBtn);
  wrap.append(cloud, row);

  function renderChips() {
    if (!values.length) {
      cloud.replaceChildren(
        opts.emptyText ? ui.h('span', 'un-qqm-chip-empty', opts.emptyText) : doc.createTextNode(''),
      );
      cloud.hidden = !opts.emptyText;
      return;
    }
    cloud.hidden = false;
    cloud.replaceChildren(...values.map(val => {
      const chip = ui.h('span', `un-qqm-draft-tag${opts.mono ? ' mono' : ''}`);
      chip.append(ui.h('span', null, val));
      const rm = doc.createElement('button');
      rm.type = 'button';
      rm.className = 'un-qqm-draft-remove';
      rm.disabled = disabled;
      rm.setAttribute('aria-label', `${opts.removePrefix} ${val}`);
      rm.append(svgIcon(doc, 'nori-ink-cross', 11, 'un-qqm-icon'));
      rm.addEventListener('click', () => {
        if (disabled) return;
        values = values.filter(v => v !== val);
        renderChips();
        opts.onChange?.([...values]);
        input.focus();
      }, { signal });
      chip.append(rm);
      return chip;
    }));
  }

  function commitPending(): boolean {
    const raw = input.value.trim();
    if (!raw) return true;
    const pieces = opts.splitBySpace ? splitIdInput(raw) : splitTokenInput(raw);
    for (const piece of pieces) {
      const err = opts.validate?.(piece);
      if (err) {
        ui.toast(err, 'bad');
        input.focus();
        return false;
      }
    }
    let changed = false;
    for (const piece of pieces) {
      if (!values.includes(piece)) {
        values.push(piece);
        changed = true;
      }
    }
    input.value = '';
    if (changed) {
      renderChips();
      opts.onChange?.([...values]);
    } else opts.onPendingChange?.();
    return true;
  }

  input.addEventListener('keydown', ev => {
    if (ev.isComposing) return;
    if (ev.key === 'Enter' || ev.key === ',' || ev.key === '，') {
      ev.preventDefault();
      commitPending();
    }
  }, { signal });

  renderChips();

  return {
    el: wrap,
    getValues: () => [...values],
    hasPending: () => !!input.value.trim(),
    setValues(next, keepPending = false) {
      values = [...new Set(next.map(v => v.trim()).filter(Boolean))];
      if (!keepPending) input.value = '';
      renderChips();
    },
    commitPending,
    setDisabled(next) {
      disabled = next;
      input.disabled = next;
      addBtn.disabled = next;
      for (const btn of cloud.querySelectorAll<HTMLButtonElement>('button')) btn.disabled = next;
    },
  };
}

export interface FriendPickerHandle {
  el: HTMLElement;
  getSelected(): string[];
  setSelected(ids: readonly string[]): void;
  setSaved(ids: readonly string[]): void;
  setFriends(list: readonly FriendItem[] | null): void;
  setDisabled(disabled: boolean): void;
}

/** 与群聊选择器对齐的好友白名单勾选组件（支持搜索备注/昵称/QQ、只看已选、刷新拉取与手动添加 QQ）。 */
export function createFriendPicker(
  ctx: WebUiPanelContext,
  opts: {
    t: typeof zh;
    initialSelected: readonly string[];
    savedSelected?: readonly string[];
    friends: readonly FriendItem[] | null;
    onRefresh?: () => Promise<readonly FriendItem[] | null>;
    onChange?: (ids: string[]) => void;
    actionButton?: HTMLElement;
  },
): FriendPickerHandle {
  const { ui, signal } = ctx;
  const { t } = opts;
  const doc = ctx.root.ownerDocument;

  let chosen = new Set(opts.initialSelected.filter(Boolean));
  let saved = new Set((opts.savedSelected ?? opts.initialSelected).filter(Boolean));
  let friends: readonly FriendItem[] | null = opts.friends;
  let onlySelected = false;
  let busy = false;
  let loading = false;

  const container = ui.h('div', 'un-qqm-manage-panel');
  const toolbar = ui.rowbar();
  const search = ui.input({ type: 'search', cls: 'grow', placeholder: t.friendsSearch, onInput: renderRows });
  search.setAttribute('aria-label', t.friendsSearch);
  const addBtn = qqmBtn(ctx, t.friendsAddManual, 'nori-sprout-plus', { size: 'sm', onClick: addManual });
  const reloadBtn = qqmBtn(ctx, t.friendsRefresh, 'nori-petal-refresh', {
    size: 'sm',
    iconOnly: true,
    onClick: () => { void reload(); },
  });
  if (!opts.onRefresh) reloadBtn.hidden = true;
  toolbar.append(search, addBtn, reloadBtn);

  const issue = ui.msgline(t.friendsUnavailable, true);
  issue.setAttribute('role', 'alert');

  const listBox = ui.h('div', 'un-qqm-group-check-list');
  const emptyLine = ui.msgline(t.friendsNoResults);

  const footer = ui.h('div', 'un-qqm-manage-footer');
  const onlyCb = ui.checkbox(t.selectedOnly, {
    onChange: checked => {
      onlySelected = checked;
      renderRows();
    },
  });
  const summaryLine = ui.h('span', 'un-qqm-desc un-qqm-tabular');
  summaryLine.setAttribute('role', 'status');
  footer.append(onlyCb.el, summaryLine);
  if (opts.actionButton) footer.append(opts.actionButton);

  container.append(toolbar, issue, listBox, emptyLine, footer);

  const known = new Map<string, { name: string; sub: string }>();
  function syncKnown() {
    known.clear();
    for (const f of friends ?? []) {
      const sub = f.remark && f.nickname && f.remark !== f.nickname ? `${f.nickname} · ${f.id}` : f.id;
      known.set(f.id, { name: f.name || f.id, sub });
    }
    for (const id of saved) if (!known.has(id)) known.set(id, { name: t.friendsUnlisted, sub: id });
    for (const id of chosen) if (!known.has(id)) known.set(id, { name: t.friendsUnlisted, sub: id });
    issue.hidden = friends !== null;
  }

  function updateSummary() {
    const parts = [`${t.selected} ${chosen.size}`];
    if (friends) parts.push(`${t.discovered} ${friends.length}`);
    summaryLine.textContent = parts.join(' · ');
  }

  function renderRows() {
    const q = search.value.trim().toLowerCase();
    const entries = [...known.entries()].sort((a, b) => {
      const aSel = chosen.has(a[0]) ? 0 : 1;
      const bSel = chosen.has(b[0]) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return a[0].localeCompare(b[0]);
    });

    const nodes: HTMLElement[] = [];
    for (const [id, info] of entries) {
      if (onlySelected && !chosen.has(id)) continue;
      if (q && !(id.includes(q) || info.name.toLowerCase().includes(q) || info.sub.toLowerCase().includes(q))) continue;

      const row = ui.h('div', 'un-qqm-group-check-row');
      const label = ui.h('label', 'un-qqm-group-check-label');
      const input = doc.createElement('input');
      input.type = 'checkbox';
      input.dataset.choice = id;
      input.checked = chosen.has(id);
      input.disabled = busy;
      input.addEventListener('change', () => {
        if (input.checked) chosen.add(id);
        else chosen.delete(id);
        updateSummary();
        opts.onChange?.([...chosen]);
        renderRows();
      }, { signal });

      const infoEl = ui.h('div', 'un-qqm-group-check-info');
      infoEl.append(
        ui.h('span', 'un-qqm-group-check-name', info.name),
        ui.h('span', 'un-qqm-chan-sub mono', info.sub),
      );
      label.append(input, infoEl);

      const right = ui.h('div', 'un-qqm-group-check-right');
      const isChosen = chosen.has(id);
      const isSaved = saved.has(id);
      const stateText = isChosen && isSaved ? t.friendsAllowed : isChosen !== isSaved ? t.pending : t.friendsNotAllowed;
      right.append(ui.pill(stateText, isChosen && isSaved ? 'on' : 'plain'));

      row.append(label, right);
      nodes.push(row);
    }

    replaceChoices(listBox, ...nodes);
    emptyLine.hidden = nodes.length > 0;
    updateSummary();
  }

  function addManual() {
    const id = search.value.trim();
    if (!isValidQqId(id)) {
      ui.toast(t.tuningBadQq, 'bad');
      search.focus();
      return;
    }
    if (!known.has(id)) known.set(id, { name: t.friendsUnlisted, sub: id });
    chosen.add(id);
    search.value = '';
    renderRows();
    opts.onChange?.([...chosen]);
  }

  async function reload() {
    if (busy || loading || !opts.onRefresh) return;
    loading = reloadBtn.disabled = true;
    try {
      const next = await opts.onRefresh();
      if (signal.aborted) return;
      friends = next;
      syncKnown();
      renderRows();
    } catch {
      if (!signal.aborted) ui.toast(t.error, 'bad');
    } finally {
      loading = false;
      reloadBtn.disabled = busy;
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

  return {
    el: container,
    getSelected: () => [...chosen],
    setSelected(ids) {
      chosen = new Set(ids.filter(Boolean));
      syncKnown();
      renderRows();
    },
    setSaved(ids) {
      saved = new Set(ids.filter(Boolean));
      syncKnown();
      renderRows();
    },
    setFriends(list) {
      friends = list;
      syncKnown();
      renderRows();
    },
    setDisabled(next) {
      busy = next;
      search.disabled = next;
      addBtn.disabled = next;
      reloadBtn.disabled = next || loading;
      onlyCb.input.disabled = next;
      renderRows();
    },
  };
}
