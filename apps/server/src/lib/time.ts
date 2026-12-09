const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

function toShanghaiDate(nowMs = Date.now()): Date {
  return new Date(nowMs + SHANGHAI_OFFSET_MS);
}

export function getBizDate(nowMs = Date.now()): string {
  const d = toShanghaiDate(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatLocalTime(nowMs = Date.now()): string {
  const d = toShanghaiDate(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function getLocalHour(nowMs = Date.now()): number {
  return toShanghaiDate(nowMs).getUTCHours();
}

export function isWithinBusinessHours(
  hours: { start: string; end: string },
  nowMs = Date.now(),
): boolean {
  const d = toShanghaiDate(nowMs);
  const curMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  const [sh, sm] = hours.start.split(':').map(Number);
  const [eh, em] = hours.end.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return true;
  const startMinutes = sh * 60 + sm;
  const endMinutes = eh * 60 + em;
  return curMinutes >= startMinutes && curMinutes <= endMinutes;
}
