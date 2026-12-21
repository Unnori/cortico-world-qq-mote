import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { pickSticker, StickerLibrary } from '../src/stickers.ts';

const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const entry = { collection: '集合', file: '集合/1.gif', mood: '开心', mime: 'image/gif', sha256: hash(gif) };
const special = { ...entry, file: '集合/2.png', mime: 'image/png', sha256: hash(png), cues: ['蛋糕'] };
let bot: string, root: string;
const openLibs: StickerLibrary[] = [];
const index = (items: object[]) => writeFileSync(join(root, 'index.json'), JSON.stringify({ schema: 1, items }));
beforeEach(() => {
  bot = mkdtempSync(join(tmpdir(), 'qqmote-local-'));
  root = join(bot, 'worlds/qqmote/stickers');
  mkdirSync(join(root, entry.collection), { recursive: true });
  writeFileSync(join(root, entry.file), gif);
  writeFileSync(join(root, special.file), png);
});
afterEach(() => {
  for (const lib of openLibs.splice(0)) lib.close();
  rmSync(bot, { recursive: true, force: true });
});

it('reviews selected files outside the filter and clears only annotations before moving them together', () => {
  const lib = new StickerLibrary(bot);
  openLibs.push(lib);
  lib.scan();
  const saved = lib.save(lib.list({}, {}).revision, entry.file, {
    tags: ['开心', '测试'], cues: ['蛋糕'], desc: '蛋糕', avoid: '严肃', pinned: true, tone: 'cute',
  });
  const files = [entry.file, special.file];
  expect(lib.list({ search: '蛋糕' }, {}).matches).toEqual([entry.file]);
  expect(lib.list({ search: '蛋糕', selectedOnly: files }, {}).matches).toHaveLength(2);
  const batch = (op: string, names: string[], folder?: string) =>
    lib.panel('batch', [lib.list({}, {}).revision, op, names, folder], {});
  expect(() => batch('clear', [entry.file, '../1.gif'])).toThrow();
  expect(() => batch('delete', files)).toThrow();
  expect(() => batch('move', files, '../outside')).toThrow();
  expect(batch('clear', [entry.file])).toMatchObject({ cleared: 1 });
  expect(() => lib.panel('batch', [saved.revision, 'move', files, ''], {})).toThrow(/变更/);
  expect(lib.list({}, {}).items.find(i => i.file === entry.file)).toMatchObject({
    tags: [], cues: [], desc: '', avoid: '', tone: 'neutral', pinned: true, taggedAt: 0, sha256: hash(gif),
  });
  batch('move', files, '');
  expect(lib.list({}, {}).matches.sort()).toEqual(['1.gif', '2.png']);
  expect(files.every(f => !existsSync(join(root, f)))).toBe(true);
  expect(existsSync(join(root, '1.gif'))).toBe(true);
});

it('retains disabled candidates, restores only selected records and limits deletion to selected trash', () => {
  const lib = new StickerLibrary(bot);
  openLibs.push(lib);
  const files = [1, 2, 3, 4, 5].map(i => {
    const data = Buffer.concat([gif, Buffer.from([i])]);
    return lib.ingestStolen({ data, sha256: hash(data), mime: 'image/gif', width: 1, height: 1,
      sourceScope: 'room', maxCandidates: 2, nowMs: Date.now() + i * 1000 }).file!;
  });
  const apply = (op: string, file: string) => lib.panel('batch', [lib.list({}, {}).revision, op, [file], ''], {});
  apply('disable', files[3]);
  expect(existsSync(join(root, files[3]))).toBe(true);
  expect(lib.list({ status: 'blocked' }, {}).matches).toEqual([files[3]]);
  apply('enable', files[3]);
  apply('promote', files[4]);
  apply('restore', files[0]);
  expect(() => apply('delete', files[0])).toThrow();
  expect(apply('delete', files[1])).toMatchObject({ deleted: 1 });
  expect(lib.list({ status: 'trash' }, {}).matches).toEqual([files[2]]);
  expect(existsSync(join(root, files[1]))).toBe(false);
  expect(existsSync(join(root, files[2]))).toBe(true);
  expect(lib.list({}, {})).toMatchObject({ total: 3, blockedCount: 0, blockedHashCount: 0 });
});

it('clears only the confirmed trash revision, counts missing files and retains unsafe entries for retry', () => {
  const lib = new StickerLibrary(bot);
  openLibs.push(lib);
  const files = [0, 1, 2, 3].map(i => {
    const data = Buffer.concat([gif, Buffer.from([i])]);
    const item = lib.ingestStolen({
      data, sha256: hash(data), mime: 'image/gif', width: 1, height: 1, sourceScope: 'room',
      maxCandidates: 1, nowMs: Date.now() + i * 1000,
    });
    return join(root, item.file!);
  });
  const before = lib.list({ status: 'trash', search: 'no-match' }, {});
  expect(before).toMatchObject({ trashCount: 3, filtered: 0 });
  expect(() => lib.emptyTrash('old')).toThrow(/变更/);
  expect(files.every(f => existsSync(f))).toBe(true);
  rmSync(files[1]);
  const otherLink = join(bot, 'protected.gif');
  linkSync(files[2], otherLink);
  const cleared = lib.emptyTrash(before.revision);
  expect(cleared).toMatchObject({ removed: 2, deleted: 1, missing: 1, failed: 1 });
  expect(files.map(f => existsSync(f))).toEqual([false, false, true, true]);
  expect(lib.list({}, {})).toMatchObject({ trashCount: 1, candidateCount: 1 });
  rmSync(otherLink);
  expect(lib.emptyTrash(cleared.revision)).toMatchObject({ deleted: 1, failed: 0 });
  expect(lib.list({}, {}).trashCount).toBe(0);
});

it('uses the current cue, prefers a fresh image, and never broadens a missing mood', () => {
  index([entry, special]);
  expect(pickSticker(bot, '开心', '给你蛋糕')?.data).toEqual(png);
  expect(pickSticker(bot, '开心', '继续')?.data).toEqual(gif);
  expect(pickSticker(bot, '委屈', '蛋糕')).toBeUndefined();
  index([special]);
  expect(pickSticker(bot, '开心', '其他话题')).toBeUndefined();
  index([entry, { ...special, cues: undefined }]);
  expect(pickSticker(bot, '开心', '', entry.sha256)?.data).toEqual(png);
});

it('falls back on missing, corrupt, mismatched, replaced and oversized assets', () => {
  const check = () => expect(pickSticker(bot, '开心', 'hello')).toBeUndefined();
  check();
  writeFileSync(join(root, 'index.json'), '{oops');
  check();
  index([{ ...entry, mime: 'image/png' }]);
  check();
  index([entry]);
  writeFileSync(join(root, entry.file), Buffer.concat([gif, gif]));
  check();
  const huge = Buffer.concat([gif, Buffer.alloc(2 * 1024 * 1024)]);
  index([{ ...entry, sha256: hash(huge) }]);
  writeFileSync(join(root, entry.file), huge);
  check();
});

it('rejects traversal and aliases to files outside the curated tree even with a matching hash', () => {
  const original = join(root, entry.file);
  const outside = join(bot, 'other');
  mkdirSync(outside);
  renameSync(original, join(outside, '1.gif'));
  linkSync(join(outside, '1.gif'), original);
  symlinkSync(outside, join(root, 'alias'), 'junction');
  for (const file of [entry.file, 'alias/1.gif', '../../../other/1.gif', '..\\..\\..\\other/1.gif', join(outside, '1.gif')]) {
    index([{ ...entry, file, collection: file.split('/')[0] }]);
    expect(pickSticker(bot, '开心', '')).toBeUndefined();
  }
});

it('supports flat root and custom subfolders, mixed multi-mood tags, custom-tag context boost, and v1 migration without importing folder names', () => {
  const flatPng = Buffer.from(png);
  const deepGif = Buffer.from(gif);
  writeFileSync(join(root, 'flat.png'), flatPng);
  mkdirSync(join(root, '日常', '猫猫'), { recursive: true });
  writeFileSync(join(root, '日常', '猫猫', 'deep.gif'), deepGif);
  mkdirSync(join(root, 'a', 'b', 'c', 'd'), { recursive: true });
  writeFileSync(join(root, 'a', 'b', 'c', 'd', 'too-deep.png'), flatPng);

  // schema v1 legacy entry: mood merges into tags, collection folder is NOT added as a tag
  index([{ ...entry, tags: ['可爱'] }]);
  const lib = new StickerLibrary(bot);
  openLibs.push(lib);
  const legacyList = lib.list({}, {});
  expect(legacyList.items[0]).toMatchObject({
    file: entry.file,
    folder: entry.collection,
    tags: ['开心', '可爱'],
  });
  expect(legacyList.items[0].tags).not.toContain('集合');

  // schema v2 multi-mood + custom tag soft boost + flat/nested paths (depth > 4 rejected)
  writeFileSync(join(root, 'index.json'), JSON.stringify({
    schema: 2,
    items: [
      { file: 'flat.png', sha256: hash(flatPng), mime: 'image/png', tags: ['震惊', '疑惑', '黑神话'] },
      { file: '日常/猫猫/deep.gif', sha256: hash(deepGif), mime: 'image/gif', tags: ['震惊'] },
      { file: 'a/b/c/d/too-deep.png', sha256: hash(flatPng), mime: 'image/png', tags: ['委屈'] },
    ],
  }));
  // Multi-mood sticker hits both 疑惑 and 震惊; custom tag "黑神话" gets preferred when mentioned in context
  expect(pickSticker(bot, '疑惑', '随便聊聊')?.data).toEqual(flatPng);
  expect(pickSticker(bot, '震惊', '今天在打黑神话')?.data).toEqual(flatPng);
  expect(pickSticker(bot, '委屈', '深度超限')).toBeUndefined();
});

it('scans flat & custom subfolders, preserves tags on folder move via sha256, filters by multi-tag AND/OR, generates webp thumbs, and prunes missing entries', async () => {
  const lib = new StickerLibrary(bot);
  openLibs.push(lib);
  const altPng = Buffer.concat([png, Buffer.from([0])]);
  writeFileSync(join(root, 'root-cat.png'), altPng);
  writeFileSync(join(root, '.hidden.png'), png);
  writeFileSync(join(root, 'not-image.png'), Buffer.from('plain text'));

  const firstScan = lib.scan();
  expect(firstScan).toMatchObject({ added: 3, moved: 0, missing: 0, total: 3 });

  // Edit tags with optimistic lock check
  const listed = lib.list({}, {});
  expect(listed.untaggedCount).toBe(3);
  expect(listed.hasRootFiles).toBe(true);
  expect(() => lib.save('stale-rev', 'root-cat.png', { tags: ['开心'] })).toThrow();

  const saved = lib.save(listed.revision, 'root-cat.png', { tags: ['开心', '玩梗', '星芒猫'], cues: ['猫猫'] });
  expect(saved.item.tags).toEqual(['开心', '玩梗', '星芒猫']);
  const saved2 = lib.save(saved.revision, entry.file, { tags: ['开心', '大肥鱼'] });

  // Filter: AND vs OR, folder root vs subfolder, status untagged
  expect(lib.list({ tags: ['开心', '玩梗'], match: 'all' }, {}).filtered).toBe(1);
  expect(lib.list({ tags: ['玩梗', '大肥鱼'], match: 'any' }, {}).filtered).toBe(2);
  expect(lib.list({ folder: '.' }, {}).filtered).toBe(1);
  expect(lib.list({ folder: entry.collection }, {}).filtered).toBe(2);
  expect(lib.list({ status: 'untagged' }, {}).filtered).toBe(1);

  // Move root-cat.png into custom folder -> scan auto-inherits tags & cues via unique sha256!
  mkdirSync(join(root, '自建分组'), { recursive: true });
  renameSync(join(root, 'root-cat.png'), join(root, '自建分组', 'root-cat.png'));
  const moveScan = lib.scan();
  expect(moveScan).toMatchObject({ added: 0, moved: 1, missing: 0, total: 3 });
  const afterMove = lib.list({ folder: '自建分组' }, {});
  expect(afterMove.items[0]).toMatchObject({
    file: '自建分组/root-cat.png',
    tags: ['开心', '玩梗', '星芒猫'],
    cues: ['猫猫'],
  });

  // WebP thumbnail generation & cache hit
  const thumbs = await lib.thumbs(['自建分组/root-cat.png', '../escape.png']);
  expect(thumbs['自建分组/root-cat.png']).toMatch(/^data:image\/webp;base64,/);
  expect(thumbs['../escape.png']).toBeUndefined();

  // Delete one image on disk -> marked missing -> pruneMissing removes only missing entry
  rmSync(join(root, special.file));
  const afterDelete = lib.list({ status: 'missing' }, {});
  expect(afterDelete.missingCount).toBe(1);
  expect(afterDelete.items[0].file).toBe(special.file);
  const pruned = lib.pruneMissing(afterDelete.revision);
  expect(pruned).toMatchObject({ removed: 1, total: 2 });
  expect(saved2.revision).not.toBe(pruned.revision);
});
