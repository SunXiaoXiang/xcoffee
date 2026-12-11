import { describe, expect, it } from 'vitest';
import {
  cartLineKey,
  cartTotals,
  defaultSelectedOptionIds,
  setCartLineQuantity,
  upsertCartLine,
  type CartLine,
} from '../miniprogram/utils/cart';

describe('miniapp cart helpers', () => {
  it('keys lines by product + sorted options', () => {
    expect(cartLineKey('p1', ['b', 'a'])).toBe('p1::a,b');
  });

  it('upserts quantity for same key and totals correctly', () => {
    const base: CartLine = {
      key: 'p1::',
      productId: 'p1',
      productName: '拿铁',
      quantity: 1,
      unitPriceCents: 2800,
      optionItemIds: [],
      optionsText: '',
      soldOut: false,
    };
    const lines = upsertCartLine([base], { ...base, quantity: 2 });
    expect(lines[0]?.quantity).toBe(3);
    expect(cartTotals(lines)).toEqual({ itemCount: 3, totalCents: 8400 });
    expect(setCartLineQuantity(lines, 'p1::', 0)).toEqual([]);
  });

  it('picks default options and falls back for required single groups', () => {
    const ids = defaultSelectedOptionIds([
      {
        id: 'g1',
        isRequired: true,
        selectionType: 'SINGLE',
        items: [
          { id: 'hot', isDefault: false, isSoldOut: false },
          { id: 'ice', isDefault: true, isSoldOut: false },
        ],
      },
    ]);
    expect(ids).toEqual(['ice']);
  });
});
