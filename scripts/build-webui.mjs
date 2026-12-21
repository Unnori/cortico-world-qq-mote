/**
 * Unnori 标准内容哈希 WebUI 构建脚本（支持 JS + CSS 独立 12 位 SHA-256 哈希）。
 *
 * 优先使用 esbuild（支持直接依赖或经 tsx 解析）进行多文件模块化打包，
 * 以安全内联本地 SVG 图标数据；未安装 esbuild 时回退为 typescript 单文件转译。
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const entryTs = new URL('webui/client.ts', root);
const entryCss = new URL('webui/style.css', root);
const distDir = new URL('dist/', root);

const normalizeLf = (text) => text.replace(/\r\n?/g, '\n');
const digest12 = (text) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);

async function loadEsbuild() {
  try {
    return await import('esbuild');
  } catch (err) {
    if (err && err.code !== 'ERR_MODULE_NOT_FOUND' && !String(err.message).includes("Cannot find package 'esbuild'")) {
      throw err;
    }
  }
  try {
    const reqRoot = createRequire(fileURLToPath(new URL('package.json', root)));
    const tsxPkg = reqRoot.resolve('tsx/package.json');
    const esbuildEntry = createRequire(tsxPkg).resolve('esbuild');
    return await import(pathToFileURL(esbuildEntry).href);
  } catch {
    return null;
  }
}

async function compileClient() {
  const esbuild = await loadEsbuild();
  if (esbuild) {
    const result = await esbuild.build({
      entryPoints: [fileURLToPath(entryTs)],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      external: ['cortico/*'],
      loader: { '.css': 'empty' },
    });
    const jsFile = result.outputFiles.find((f) => f.path.endsWith('.js')) ?? result.outputFiles[0];
    if (!jsFile) throw new Error('esbuild produced no JavaScript output');
    const output = normalizeLf(jsFile.text);
    if (/\bfrom\s*['"]cortico\//.test(output) || /\bimport\s*\(\s*['"]cortico\//.test(output)) {
      throw new Error('Browser bundle must not contain runtime imports from cortico/* (use import type only)');
    }
    if (/\bfrom\s*['"]node:/.test(output) || /\bimport\s*\(\s*['"]node:/.test(output)) {
      throw new Error('Browser bundle must not contain runtime imports from node:*');
    }
    return output;
  }

  const ts = (await import('typescript')).default;
  const source = normalizeLf(readFileSync(entryTs, 'utf8'));
  const output = normalizeLf(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
        newLine: ts.NewLineKind.LineFeed,
      },
    }).outputText,
  );
  if (/^\s*import\b/m.test(output)) {
    throw new Error('Single-file browser entry must not have runtime imports (install esbuild to bundle local modules)');
  }
  return output;
}

const jsText = await compileClient();
const cssText = existsSync(entryCss) ? normalizeLf(readFileSync(entryCss, 'utf8')) : '';

const jsName = `webui-${digest12(jsText)}.js`;
const cssName = cssText ? `webui-${digest12(cssText)}.css` : null;

mkdirSync(distDir, { recursive: true });
writeFileSync(new URL(jsName, distDir), jsText, 'utf8');
if (cssName) writeFileSync(new URL(cssName, distDir), cssText, 'utf8');

const manifestPath = new URL('package.json', root);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.cortico = manifest.cortico ?? {};
manifest.cortico.webUiClient = `dist/${jsName}`;
if (cssName) manifest.cortico.webUiStyle = `dist/${cssName}`;
else delete manifest.cortico.webUiStyle;

if (Array.isArray(manifest.files)) {
  manifest.files = manifest.files.filter((p) => p !== 'dist' && !p.startsWith('dist/'));
  const distEntries = cssName ? [manifest.cortico.webUiClient, manifest.cortico.webUiStyle] : [manifest.cortico.webUiClient];
  const insertAt = Math.min(1, manifest.files.length);
  manifest.files.splice(insertAt, 0, ...distEntries);
}

const tmpManifest = new URL(`.tmp-package-${process.pid}-${randomBytes(4).toString('hex')}.json`, root);
try {
  writeFileSync(tmpManifest, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  renameSync(tmpManifest, manifestPath);
} finally {
  rmSync(tmpManifest, { force: true });
}

for (const name of readdirSync(distDir)) {
  if (/^webui-[a-f0-9]{12}\.(?:js|css)$/.test(name) && name !== jsName && name !== cssName) {
    unlinkSync(new URL(name, distDir));
  }
}

console.log(`Built dist/${jsName}${cssName ? ` and dist/${cssName}` : ''}`);
