export type CartLine = {
  key: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  optionItemIds: string[];
  optionsText: string;
  soldOut: boolean;
};

export function cartLineKey(productId: string, optionItemIds: string[]): string {
  const opts = [...optionItemIds].sort().join(',');
  return `${productId}::${opts}`;
}

export function upsertCartLine(lines: CartLine[], next: CartLine): CartLine[] {
  const idx = lines.findIndex((l) => l.key === next.key);
  if (idx === -1) return [...lines, next];
  const copy = lines.slice();
  copy[idx] = {
    ...copy[idx],
    quantity: copy[idx].quantity + next.quantity,
    unitPriceCents: next.unitPriceCents,
    optionsText: next.optionsText,
    soldOut: next.soldOut,
  };
  return copy;
}

export function setCartLineQuantity(lines: CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity <= 0) return lines.filter((l) => l.key !== key);
  return lines.map((l) => (l.key === key ? { ...l, quantity } : l));
}

export function cartTotals(lines: CartLine[]): { itemCount: number; totalCents: number } {
  return lines.reduce(
    (acc, line) => {
      acc.itemCount += line.quantity;
      acc.totalCents += line.unitPriceCents * line.quantity;
      return acc;
    },
    { itemCount: 0, totalCents: 0 },
  );
}

export function defaultSelectedOptionIds(
  groups: Array<{
    id: string;
    isRequired: boolean;
    selectionType: 'SINGLE' | 'MULTIPLE';
    excludedItemIds?: string[];
    items: Array<{ id: string; isDefault: boolean; isSoldOut: boolean }>;
  }>,
): string[] {
  const selected: string[] = [];
  for (const group of groups) {
    const excluded = new Set(group.excludedItemIds ?? []);
    const available = group.items.filter((i) => !excluded.has(i.id) && !i.isSoldOut);
    const defaults = available.filter((i) => i.isDefault);
    if (defaults.length > 0) {
      if (group.selectionType === 'SINGLE') selected.push(defaults[0].id);
      else selected.push(...defaults.map((d) => d.id));
    } else if (group.isRequired && group.selectionType === 'SINGLE' && available[0]) {
      selected.push(available[0].id);
    }
  }
  return selected;
}
