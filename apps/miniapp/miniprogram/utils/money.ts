export function formatCents(cents: number): string {
  const yuan = (cents / 100).toFixed(2);
  return `¥${yuan}`;
}

export function sumLineCents(unitCents: number, quantity: number): number {
  return unitCents * quantity;
}
