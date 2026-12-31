/**
 * QQ 侧零依赖公共目录图片元数据清理器（R09）：
 * - PNG: 仅保留关键块 + sRGB/gAMA/cHRM/pHYs/tRNS/PLTE，剥离 tEXt/zTXt/iTXt/eXIf/tIME 与 IEND 后尾随字节。
 * - JPEG: 解析 entropy-coded 扫描段（0xFF 0x00 / RST0..RST7），剥离 APP1..APP15/COM 并严格在 EOI 截断。
 * - WebP: 剥离 EXIF/XMP/ICCP 块并重建 RIFF 长度头。
 * 清理失败绝不静默降级发送原图。
 */
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'pHYs']);

export function sanitizePublicImage(
  bytes: Buffer,
  mime: string,
  opts?: { preserveCustomMetadata?: boolean },
): { ok: true; bytes: Buffer; stripped: boolean } | { ok: false; error: string } {
  const preserve = opts?.preserveCustomMetadata === true;
  const m = mime.toLowerCase();
  if (m === 'image/png') {
    if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIG)) return { ok: false, error: '无效 PNG 文件' };
    const chunks: Buffer[] = [PNG_SIG];
    let pos = 8;
    let sawIend = false;
    while (pos + 12 <= bytes.length) {
      const len = bytes.readUInt32BE(pos);
      const end = pos + 12 + len;
      if (end > bytes.length) return { ok: false, error: 'PNG 块结构损坏' };
      const type = bytes.subarray(pos + 4, pos + 8).toString('latin1');
      if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') return { ok: false, error: '无法验证多帧 PNG' };
      if (preserve || PNG_KEEP.has(type)) chunks.push(bytes.subarray(pos, end));
      pos = end;
      if (type === 'IEND') { sawIend = true; break; }
    }
    if (!sawIend) return { ok: false, error: 'PNG 缺少 IEND 结束块' };
    const out = Buffer.concat(chunks);
    return { ok: true, bytes: out, stripped: out.length !== bytes.length };
  }
  if (m === 'image/jpeg') {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return { ok: false, error: '无效 JPEG 文件' };
    const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
    let pos = 2;
    let sawEoi = false;
    while (pos < bytes.length) {
      if (bytes[pos] !== 0xff) return { ok: false, error: 'JPEG 段标记异常' };
      while (pos < bytes.length && bytes[pos] === 0xff) pos++;
      if (pos >= bytes.length) break;
      const marker = bytes[pos++];
      if (marker === 0xd9) {
        out.push(Buffer.from([0xff, 0xd9]));
        sawEoi = true;
        break;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        out.push(Buffer.from([0xff, marker]));
        continue;
      }
      if (pos + 2 > bytes.length) return { ok: false, error: 'JPEG 段长度截断' };
      const segLen = bytes.readUInt16BE(pos);
      if (segLen < 2 || pos + segLen > bytes.length) return { ok: false, error: 'JPEG 段长度非法' };
      const segData = bytes.subarray(pos - 2, pos + segLen);
      const isMeta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
      if (preserve || !isMeta) out.push(segData);
      pos += segLen;
      if (marker === 0xda) {
        // Entropy-coded scan data until next unstuffed marker
        const scanStart = pos;
        while (pos < bytes.length) {
          if (bytes[pos] !== 0xff) { pos++; continue; }
          let mPos = pos + 1;
          while (mPos < bytes.length && bytes[mPos] === 0xff) mPos++;
          if (mPos >= bytes.length) return { ok: false, error: 'JPEG 扫描段未闭合' };
          const next = bytes[mPos];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            pos = mPos + 1;
            continue;
          }
          out.push(bytes.subarray(scanStart, pos));
          break;
        }
      }
    }
    if (!sawEoi) return { ok: false, error: 'JPEG 缺少 EOI 结束标记' };
    const clean = Buffer.concat(out);
    return { ok: true, bytes: clean, stripped: clean.length !== bytes.length };
  }
  if (m === 'image/webp') {
    if (bytes.length < 12 || bytes.subarray(0, 4).toString('latin1') !== 'RIFF' || bytes.subarray(8, 12).toString('latin1') !== 'WEBP') {
      return { ok: false, error: '无效 WebP 文件' };
    }
    const chunks: Buffer[] = [];
    let pos = 12;
    while (pos + 8 <= bytes.length) {
      const fourcc = bytes.subarray(pos, pos + 4).toString('latin1');
      const size = bytes.readUInt32LE(pos + 4);
      const padded = size + (size & 1);
      const end = pos + 8 + padded;
      if (end > bytes.length) return { ok: false, error: 'WebP 块结构损坏' };
      if (preserve || !['EXIF', 'XMP ', 'ICCP'].includes(fourcc)) {
        chunks.push(bytes.subarray(pos, end));
      }
      pos = end;
    }
    const body = Buffer.concat(chunks);
    const hdr = Buffer.alloc(12);
    hdr.write('RIFF', 0, 'latin1');
    hdr.writeUInt32LE(4 + body.length, 4);
    hdr.write('WEBP', 8, 'latin1');
    const clean = Buffer.concat([hdr, body]);
    return { ok: true, bytes: clean, stripped: clean.length !== bytes.length };
  }
  return { ok: true, bytes, stripped: false };
}

// Independent of the producer's cleanup flag. Inspect the final pixels with
// libvips before either base64 or shared-directory transport can see them.
export async function verifyOutgoingPixels(
  bytes: Buffer,
  mime: string,
  opts?: { preserveCustomMetadata?: boolean },
): Promise<Buffer> {
  const preserve = opts?.preserveCustomMetadata === true;
  const png = bytes.subarray(0, 8).equals(PNG_SIG);
  const webp = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
  if (!png && !webp) {
    if (/^image\/(png|webp)$/i.test(mime)) throw new Error('image_format_mismatch');
    if (preserve && /^image\/jpeg$/i.test(mime)) {
      const checked = sanitizePublicImage(bytes, 'image/jpeg', { preserveCustomMetadata: true });
      if (!checked.ok) throw new Error('invalid_image');
      return checked.bytes;
    }
    return bytes;
  }
  const format = png ? 'image/png' : 'image/webp';
  const checkedContainer = sanitizePublicImage(bytes, format, { preserveCustomMetadata: preserve });
  if (!checkedContainer.ok) throw new Error('invalid_image');
  const { default: sharp } = await import('sharp');
  async function decode(input: Buffer) {
    const image = sharp(input, { limitInputPixels: 24_000_000, failOn: 'warning' });
    const meta = await image.metadata();
    if ((meta.pages ?? 1) !== 1 || meta.width > 12000 || meta.height > 12000) throw new Error('unverified_image');
    const { data, info } = await image.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.channels !== 4) throw new Error('unexpected_channels');
    const alpha = Buffer.alloc(8), rgb = Buffer.alloc(8);
    for (let i = 0; i < 64; i++) {
      const pos = (n: number) => ((n % info.height) * info.width + Math.floor(n / info.height)) * 4;
      alpha[i >> 3] |= (data[pos(i) + 3] & 1) << (7 - i % 8);
      rgb[i >> 3] |= (data[pos(Math.floor(i / 3)) + i % 3] & 1) << (7 - i % 8);
    }
    return { data, info, alpha: alpha.toString('latin1') === 'stealth_', rgb: rgb.toString('latin1') === 'stealth_' };
  }
  const first = await decode(checkedContainer.bytes);
  if (!first.alpha && !first.rgb) return checkedContainer.bytes;
  // Stealth pixel stego detected: ALWAYS scrub affected LSB planes and strip container metadata.
  const { data, info } = first;
  for (let i = 0; i < data.length; i++) {
    if (i % 4 === 3) {
      if (first.alpha) data[i] = data[i] >= 254 ? 255 : data[i] & 254;
    } else if (first.rgb) data[i] &= 254;
  }
  const encoder = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
  const encoded = await (png ? encoder.png() : encoder.webp({ lossless: true })).toBuffer();
  const final = sanitizePublicImage(encoded, format, { preserveCustomMetadata: false });
  if (!final.ok) throw new Error('invalid_output');
  const verified = await decode(final.bytes);
  if (verified.alpha || verified.rgb) throw new Error('hidden_metadata');
  return final.bytes;
}
