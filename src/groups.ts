import { randomUUID } from 'node:crypto';
import type { World } from 'cortico/core/types.ts';
import type { WorldContext } from 'cortico/world.ts';
import { accountEndpoint, groupList, QQMOTE_TOKEN, type QQMoteConfigSection } from './config.ts';
import { OneBot } from './driver.ts';
import type zh from './locales/zh.json';
import { opaqueId } from './scene.ts';

export interface GroupHost {
  available(): boolean;
  open(scope: string, world: World): Promise<() => Promise<void>>;
  archives?: { location: string; count(): number; clear(): boolean };
}

export interface SuspendOptions {
  /** 瞬断重连时保留近期上下文缓冲、已发消息表与媒体缓存，仅取消在途任务与定时防抖。 */
  preserveContext?: boolean;
}

export interface Lane extends World {
  suspend(opts?: SuspendOptions): Promise<void>;
  input(event: Record<string, unknown>): void;
  listening(): boolean;
}

type Entry = { lane: Lane; close: () => Promise<void> };
type Context = WorldContext<QQMoteConfigSection>;
type Labels = typeof zh;

/** 主群从不换绑。新群独立启动成功、选择写盘后才允许接收，取消先撤销发送权再关机。 */
export class Groups {
  private selected = new Set<string>();
  private entries = new Map<string, Entry>();
  private revision = randomUUID();
  private changing?: Promise<void>;
  private closed = false;
  private closing?: Promise<void>;

  constructor(private readonly ctx: Context, private readonly host: GroupHost,
    private readonly main: Lane, private readonly primary: string, private readonly account: string,
    private readonly driver: OneBot, private readonly make: (group: string) => Lane) {}

  enabled(id: string) { return !this.closed && this.selected.has(id) && this.host.available(); }
  lanes() { return [this.main, ...Array.from(this.entries.values(), entry => entry.lane)]; }
  listeningIds() {
    return [...this.selected].filter(id => this.enabled(id)
      && (id === this.primary ? this.main : this.entries.get(id)?.lane)?.listening());
  }
  dispatch(id: string, event: Record<string, unknown>) {
    if (!this.enabled(id)) return;
    (id === this.primary ? this.main : this.entries.get(id)?.lane)?.input(event);
  }

  async update(ids: string[], persist: boolean) {
    if (this.closed || this.changing) throw Error('busy');
    const change = this.changing = this.apply(ids, persist);
    try { await change; } finally { this.changing = undefined; }
  }

  private async apply(ids: string[], persist: boolean) {
    const next = new Set(ids);
    const added = new Map<string, Entry>();
    try {
      for (const id of ids) {
        if (this.closed) throw Error('closed');
        if (id === this.primary || this.entries.has(id)) continue;
        const lane = this.make(id);
        const close = await this.host.open(opaqueId(this.account, id), lane);
        added.set(id, { lane, close });
      }
      if (this.closed) throw Error('closed');
      if (persist) {
        const previous = this.ctx.cfg.listenGroups;
        try { this.ctx.persist({ listenGroups: ids }); }
        catch (error) { this.ctx.cfg.listenGroups = previous; throw error; }
      }
    } catch (error) {
      await Promise.allSettled(Array.from(added.values(), entry => entry.close()));
      throw error;
    }
    const disableMain = this.selected.has(this.primary) && !next.has(this.primary);
    this.selected = next;
    this.revision = randomUUID();
    for (const [id, entry] of added) this.entries.set(id, entry);
    const stopping = disableMain ? [this.main.suspend()] : [];
    for (const [id, entry] of this.entries) {
      if (next.has(id)) continue;
      this.entries.delete(id);
      stopping.push(entry.lane.suspend().finally(entry.close));
    }
    await Promise.all(stopping);
  }

  stop() {
    this.closed = true;
    return this.closing ??= this.closeAll();
  }

  private async closeAll() {
    await this.changing?.catch(() => undefined);
    const entries = [...this.entries.values()];
    this.entries.clear();
    await Promise.all(entries.map(entry => entry.lane.suspend().finally(entry.close)));
  }

  async panel(method: string, args: unknown[], t: Labels) {
    if (method === 'save') {
      if (args[0] !== this.revision || this.changing || this.closed) throw Error(t.changed);
      const { self } = accountEndpoint(this.ctx.cfg);
      if (self && this.account !== self) throw Error(t.checkLogin);
      if (!self && this.account) {
        try { this.ctx.persist({ expectedSelfId: this.account }); } catch { /* ignore */ }
      }
      let ids: string[];
      try { ids = groupList(args[1]); } catch { throw Error(t.badId); }
      try { await this.update(ids, true); } catch { throw Error(t.saveError); }
    } else if (method !== 'list') throw Error(t.changed);
    const discover = method === 'list' ? await discoverGroups(this.ctx, this.driver, this.account) : {};
    return {
      ...discover, revision: this.revision, selected: [...this.selected],
      listening: this.listeningIds(),
      t,
    };
  }
}

async function discoverGroups(ctx: Context, driver: OneBot, account: string) {
  try {
    const { self } = accountEndpoint(ctx.cfg);
    if (!self || self === account) return { groups: await driver.groups() };
  } catch { return { groups: null }; }
  return { groups: null };
}

/** 停用期间也可配置。临时连接只查本号与群名，丢弃所有推送。 */
export async function inactivePanel(
  ctx: Context,
  method: string,
  args: unknown[],
  t: Labels,
  readToken: () => string = () => ctx.secret(QQMOTE_TOKEN),
) {
  const self = ctx.cfg.expectedSelfId;
  const selected = groupList(ctx.cfg.listenGroups ?? (ctx.cfg.groupIds ? [ctx.cfg.groupIds] : []));
  const revision = JSON.stringify([self, ctx.cfg.groupIds, selected]);
  if (method === 'save') {
    if (args[0] !== revision) throw Error(t.changed);
    if (self && !accountEndpoint(ctx.cfg).self) throw Error(t.checkLogin);
    let ids: string[];
    try { ids = groupList(args[1]); } catch { throw Error(t.badId); }
    const groupIds = ctx.cfg.groupIds && ids.includes(ctx.cfg.groupIds) ? ctx.cfg.groupIds : (ids[0] || '');
    const old = { groupIds: ctx.cfg.groupIds, listenGroups: ctx.cfg.listenGroups };
    try { ctx.persist({ groupIds, listenGroups: ids }); }
    catch { Object.assign(ctx.cfg, old); throw Error(t.saveError); }
    return { selected: ids, listening: [], revision: JSON.stringify([self, groupIds, ids]), t };
  }
  if (method !== 'list') throw Error(t.changed);
  const driver = new OneBot(() => {}, () => {}, { heartbeatIntervalMs: 0 });
  const base = { t, selected, revision, listening: [] };
  try {
    const logged = await driver.start(accountEndpoint(ctx.cfg).url, readToken());
    return { ...base, ...await discoverGroups(ctx, driver, logged), discoveredAccount: logged };
  } catch { return { ...base, groups: null }; }
  finally { driver.stop(); }
}
