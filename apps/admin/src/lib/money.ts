import { formatCents } from '@xcoffee/shared';

export function yuanToCents(yuan: string): number {
  const n = Number(yuan);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

export function centsToYuanInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

export { formatCents };
