/**
 * 零大模型、零新增依赖的两阶段纯本地图片视觉去重（基于内置 sharp）：
 * - 第一闸（极速初筛，< 0.4ms 扫全库）：64-bit dHash (<=4) + 64-bit DCT pHash (<=6)
 * - 第二闸（防同角色系列表情误杀，< 1ms）：32x32 RGB 像素差异（MAE <= 10 且明显变化像素 <= 15%）
 */

export interface VisualFingerprint {
  /** 16 位十六进制 64-bit 差值哈希 */
  dhash: string;
  /** 16 位十六进制 64-bit DCT 感知哈希 */
  phash: string;
}

export const VISUAL_STAGE1_MAX_DHASH = 4;
export const VISUAL_STAGE1_MAX_PHASH = 6;
export const VISUAL_STAGE2_MAX_MAE = 10;
export const VISUAL_STAGE2_MAX_CHANGED_PCT = 15;

const DCT_SIZE = 32;
const DCT_COS: Float64Array[] = Array.from({ length: 8 }, (_, u) =>
  Float64Array.from({ length: DCT_SIZE }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / (2 * DCT_SIZE))),
);

const HEX64_RE = /^[0-9a-f]{16}$/;

function toHex64(bits: bigint): string {
  return (bits & 0xffffffffffffffffn).toString(16).padStart(16, '0');
}

function computeDHash(gray9x8: Uint8Array): bigint {
  let bits = 0n;
  let shift = 0n;
  for (let y = 0; y < 8; y++) {
    const row = y * 9;
    for (let x = 0; x < 8; x++) {
      if (gray9x8[row + x] > gray9x8[row + x + 1]) bits |= (1n << shift);
      shift++;
    }
  }
  return bits;
}

function computePHash(gray32x32: Uint8Array): bigint {
  const tmp = new Float64Array(8 * DCT_SIZE);
  for (let y = 0; y < DCT_SIZE; y++) {
    const rowOff = y * DCT_SIZE;
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      const cu = DCT_COS[u];
      for (let x = 0; x < DCT_SIZE; x++) sum += gray32x32[rowOff + x] * cu[x];
      tmp[u * DCT_SIZE + y] = sum;
    }
  }
  const vals = new Float64Array(64);
  for (let v = 0; v < 8; v++) {
    const cv = DCT_COS[v];
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      const uOff = u * DCT_SIZE;
      for (let y = 0; y < DCT_SIZE; y++) sum += tmp[uOff + y] * cv[y];
      vals[v * 8 + u] = sum;
    }
  }
  const ac = Array.from(vals.subarray(1)).sort((a, b) => a - b);
  const median = ac[Math.floor(ac.length / 2)] ?? 0;
  let bits = 0n;
  for (let i = 1; i < 64; i++) {
    if (vals[i] > median) bits |= (1n << BigInt(i));
  }
  return bits;
}

export function isValidHex64(raw: unknown): raw is string {
  return typeof raw === 'string' && HEX64_RE.test(raw);
}

export function parseHex64(hex: string): bigint | undefined {
  if (!HEX64_RE.test(hex)) return undefined;
  return BigInt(`0x${hex}`);
}

export function hamming64(a: bigint, b: bigint): number {
  let x = (a ^ b) & 0xffffffffffffffffn;
  let count = 0;
  while (x > 0n) {
    x &= (x - 1n);
    count++;
  }
  return count;
}

export function isVisualStage1Match(
  aD: bigint,
  aP: bigint,
  bD: bigint,
  bP: bigint,
): boolean {
  return hamming64(aD, bD) <= VISUAL_STAGE1_MAX_DHASH && hamming64(aP, bP) <= VISUAL_STAGE1_MAX_PHASH;
}

/** 单次解码并计算 64-bit dHash 与 DCT pHash（动图自动取首帧，透明底统一垫白）。 */
export async function computeVisualFingerprint(buf: Buffer): Promise<VisualFingerprint> {
  const { default: sharp } = await import('sharp');
  const gray64 = await sharp(buf, { limitInputPixels: 24_000_000, pages: 1, failOn: 'none' })
    .autoOrient()
    .flatten({ background: '#ffffff' })
    .grayscale()
    .resize(64, 64, { fit: 'fill' })
    .raw()
    .toBuffer();

  const [g9x8, g32] = await Promise.all([
    sharp(gray64, { raw: { width: 64, height: 64, channels: 1 } }).resize(9, 8, { fit: 'fill' }).raw().toBuffer(),
    sharp(gray64, { raw: { width: 64, height: 64, channels: 1 } }).resize(32, 32, { fit: 'fill' }).raw().toBuffer(),
  ]);
  return {
    dhash: toHex64(computeDHash(g9x8)),
    phash: toHex64(computePHash(g32)),
  };
}

/** 生成 32x32 RGB 紧凑像素阵列（3072 字节），仅用于第二闸精判，防止同系列角色图误杀。 */
export async function computeRgb32(buf: Buffer): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  return sharp(buf, { limitInputPixels: 24_000_000, pages: 1, failOn: 'none' })
    .autoOrient()
    .flatten({ background: '#ffffff' })
    .resize(32, 32, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();
}

export function compareRgb32(a: Buffer, b: Buffer): { mae: number; changedPct: number } {
  const nPix = 32 * 32;
  if (a.length < nPix * 3 || b.length < nPix * 3) return { mae: 255, changedPct: 100 };
  let sumAbs = 0;
  let strong = 0;
  for (let i = 0; i < nPix; i++) {
    const off = i * 3;
    const diff = Math.abs(a[off] - b[off]) + Math.abs(a[off + 1] - b[off + 1]) + Math.abs(a[off + 2] - b[off + 2]);
    sumAbs += diff;
    if (diff > 60) strong++;
  }
  return {
    mae: sumAbs / (nPix * 3),
    changedPct: (strong / nPix) * 100,
  };
}

export function isVisualStage2Duplicate(aRgb: Buffer, bRgb: Buffer): boolean {
  const { mae, changedPct } = compareRgb32(aRgb, bRgb);
  return mae <= VISUAL_STAGE2_MAX_MAE && changedPct <= VISUAL_STAGE2_MAX_CHANGED_PCT;
}
