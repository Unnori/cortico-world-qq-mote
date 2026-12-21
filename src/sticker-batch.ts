/** Shared by the settings panel and the World; the Provider may accept fewer images. */
export const STICKER_TAG_BATCH = { min: 1, max: 10, defaultSize: 4 } as const;

export function isStickerTagBatchSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    && value >= STICKER_TAG_BATCH.min && value <= STICKER_TAG_BATCH.max;
}
