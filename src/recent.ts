import { createReadStream, lstatSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { listRuns } from 'cortico/core/run.ts';
import { isRecord } from './normalize.ts';

const LIMIT = 256;
const DIGEST = /^[a-f0-9]{32}$/;

export function rememberKey(keys: Set<string>, key: string) {
  if (!DIGEST.test(key)) throw Error('Invalid trigger digest');
  keys.add(key);
  if (keys.size > LIMIT) keys.delete(keys.values().next().value!);
}

function directory(base: string, name: string) {
  const path = resolve(base, name);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (relative(base, path) !== name || (info && !info.isDirectory())) throw Error('Invalid archive directory');
  return info ? path : undefined;
}

/** 读取旧版多 Core 副群归档中的去重摘要，不打开或改写旧目录。 */
export async function seedLegacy(dataDir: string, scope: string, current: Set<string>) {
  if (!DIGEST.test(scope)) throw Error('Invalid scope');
  if (current.size >= LIMIT) return;
  const root = directory(dataDir, 'group-runs');
  const old = root && directory(root, scope);
  const runs = old && directory(old, 'runs');
  if (!runs || !old) return;
  const keys: { cursor: number; key: string }[] = [];
  for (const run of listRuns(old)) {
    const dir = directory(runs, run);
    if (!dir) continue;
    const path = resolve(dir, 'events.jsonl');
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Invalid archive');
    const input = createReadStream(path, { encoding: 'utf8' });
    try {
      for await (const line of createInterface({ input, crlfDelay: Infinity })) {
        if (!line.trim()) continue;
        const event: unknown = JSON.parse(line);
        if (!isRecord(event) || event.source !== 'qqmote' || event.type !== 'qqmote.scene') continue;
        if (!isRecord(event.meta) || !isRecord(event.meta.scene) || event.meta.scene.scope !== scope
            || event.run !== run || typeof event.cursor !== 'number' || !Number.isSafeInteger(event.cursor)
            || typeof event.meta.triggerKey !== 'string' || !DIGEST.test(event.meta.triggerKey)) {
          throw Error('Invalid legacy scene');
        }
        keys.push({ cursor: event.cursor, key: event.meta.triggerKey });
        if (keys.length >= 2 * LIMIT) keys.sort((a, b) => b.cursor - a.cursor).length = LIMIT;
      }
    } catch {
      throw Error('Cannot verify legacy scene digests');
    } finally {
      input.destroy();
    }
  }
  const recent = new Set<string>();
  for (const { key } of keys.sort((a, b) => a.cursor - b.cursor)) rememberKey(recent, key);
  for (const key of current) rememberKey(recent, key);
  current.clear();
  for (const key of recent) current.add(key);
}
