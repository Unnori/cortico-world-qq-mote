import type { ArchiveStore } from './archive.ts';
import type { OneBot } from './driver.ts';
import { wakeReason, type Line } from './normalize.ts';
import type { SceneBuffer } from './scene.ts';

export function localQuote(line: Line, buffer: SceneBuffer, archive: ArchiveStore | undefined,
  scope: string, self: string, cleared: number, now: number): Line | undefined {
  if (!line.reply || line.reply === line.id) return;
  const cached = buffer.find(line.reply);
  if (cached && !cached.shared) return cached;
  let row: Line | undefined;
  try {
    row = archive?.quotedLine(scope, line.reply, self);
  } catch {
    // 流水账暂时不可读时，不赋予引用唤醒权；明确点名仍可走平台查询。
    return cached;
  }
  if (!row || row.atMs <= cleared || row.atMs < now - buffer.maxAgeMs || row.atMs > now) return cached;
  return row.bot ? row : cached ?? row;
}

export function groupReason(line: Line, onReply: boolean, sent: Pick<ReadonlyMap<string, number>, 'has'>,
  quote: Line | undefined, ownerWake: boolean) {
  return wakeReason(line, onReply, {
    has: id => sent.has(id) || (quote?.id === id && quote.bot === true),
  }, quote?.shared, ownerWake);
}

/** 已确认的机器人发言优先于共号回声。远端查询只补这一轮，不写回缓冲、不改变唤醒判定。 */
export async function recoverQuote(line: Line, history: readonly Line[], buffer: SceneBuffer,
  opts: {
    driver: Pick<OneBot, 'quotedMessage'>; group: string; self: string; signal: AbortSignal; owner?: string;
    cleared: number; remote: boolean; media: boolean; sent: Pick<ReadonlyMap<string, number>, 'has'>;
    prepare(row: Line): void;
  }) {
  const id = line.reply ?? line.groupContext?.quote;
  if (!id || id === line.id || line.repeatQuote || opts.signal.aborted) return history;
  const existing = history.find(r => r.id === id) ?? buffer.find(id);
  const target = line.reply === id ? line : { ...line, reply: id };
  if (existing && !history.includes(existing)) history = buffer.withQuote(target, history, existing, Date.now());
  if (!opts.remote || (existing && !(opts.media && existing.archivedMedia))) return history;
  const row = await opts.driver.quotedMessage(id, opts.group, opts.self, opts.signal, opts.owner);
  if (!row || opts.signal.aborted || row.id !== id || row.atMs <= opts.cleared) return history;
  if (opts.sent.has(id) || existing?.bot) {
    if (!row.shared && !row.bot) return history;
    Object.assign(row, { sender: opts.self, bot: true, shared: false, label: '你' });
  }
  opts.prepare(row);
  return buffer.withQuote(target, history, row, Date.now());
}
