/** 空白表示不限时；24:00 只可作为一天的结束。 */
export function parseActiveHours(spec: string): { start: number; end: number } | null | undefined {
  if (!spec.trim()) return null;
  const match = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*-\s*([01]?\d|2[0-4]):([0-5]\d)\s*$/.exec(spec);
  if (!match) return;
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  if (end > 1440) return;
  return { start, end };
}
