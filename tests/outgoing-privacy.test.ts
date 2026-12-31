import sharp from 'sharp';
import { expect, it } from 'vitest';
import { sendMediaUnits } from '../src/async/transport.ts';

it.each(['png', 'webp'])('cleans %s at the driver boundary and rejects a corrupt companion', async format => {
  const raw = Buffer.alloc(37 * 53 * 4, 255);
  let bit = 0;
  for (const byte of Buffer.from('stealth_pngcomp\0\0\0\x28dummy')) {
    for (let shift = 7; shift >= 0; shift--, bit++) {
      raw[4 * (bit % 53 * 37 + Math.floor(bit / 53)) + 3] = 254 + ((byte >> shift) & 1);
    }
  }
  const encoder = sharp(raw, { raw: { width: 37, height: 53, channels: 4 } });
  const input = await (format === 'png' ? encoder.png() : encoder.webp({ lossless: true })).toBuffer();
  const sent: Buffer[] = [];
  const result = await sendMediaUnits({
    targetKind: 'group', targetId: '1', checkBeforeSend: () => ({ ok: true }),
    driver: { sendMediaUnit: async unit => { sent.push(unit.bytes!); return { kind: 'confirmed', id: '1' }; } },
    transport: { mode: 'base64_ws' },
    units: [input, input.subarray(0, 16)].map((bytes, i) => ({
      unitId: String(i), name: `image.${format}`, kind: 'image', mime: `image/${format}`, bytes,
    })),
  });
  expect(result.results.map(x => x.status)).toEqual(['accepted', 'rejected']);
  expect(sent).toHaveLength(1);
  const decoded = await sharp(sent[0]).ensureAlpha().raw().toBuffer();
  expect(decoded.equals(Buffer.alloc(raw.length, 255))).toBe(true);
});
