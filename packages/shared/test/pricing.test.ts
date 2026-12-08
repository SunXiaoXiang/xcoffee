import { describe, expect, it } from 'vitest';
import {
  calculateOrderPricing,
  formatCents,
  validateAndPriceCartItem,
} from '../src/pricing.js';
import type { OptionGroupRule } from '../src/types.js';

const baseGroups: OptionGroupRule[] = [
  {
    id: 'grp_size',
    name: '杯型',
    selectionType: 'SINGLE',
    isRequired: true,
    maxSelect: 1,
    excludedItemIds: [],
    items: [
      { id: 'opt_m', name: '中杯', priceDeltaCents: 0, isSoldOut: false },
      { id: 'opt_l', name: '大杯', priceDeltaCents: 300, isSoldOut: false },
    ],
  },
  {
    id: 'grp_temp',
    name: '温度',
    selectionType: 'SINGLE',
    isRequired: true,
    maxSelect: 1,
    excludedItemIds: ['opt_hot'],
    items: [
      { id: 'opt_ice', name: '正常冰', priceDeltaCents: 0, isSoldOut: false },
      { id: 'opt_hot', name: '热', priceDeltaCents: 0, isSoldOut: false },
    ],
  },
  {
    id: 'grp_milk',
    name: '奶基底',
    selectionType: 'SINGLE',
    isRequired: false,
    maxSelect: 1,
    excludedItemIds: [],
    items: [
      { id: 'opt_oat', name: '燕麦奶', priceDeltaCents: 500, isSoldOut: true },
      { id: 'opt_coconut', name: '椰奶', priceDeltaCents: 300, isSoldOut: false },
    ],
  },
  {
    id: 'grp_addon',
    name: '加料',
    selectionType: 'MULTIPLE',
    isRequired: false,
    maxSelect: 2,
    excludedItemIds: [],
    items: [
      { id: 'opt_shot', name: '额外浓缩', priceDeltaCents: 400, isSoldOut: false },
      { id: 'opt_cream', name: '奶油顶', priceDeltaCents: 300, isSoldOut: false },
      { id: 'opt_syrup', name: '香草糖浆', priceDeltaCents: 200, isSoldOut: false },
    ],
  },
];

describe('coffee pricing engine', () => {
  it('calculates unit and line totals in integer cents with snapshots', () => {
    const item = validateAndPriceCartItem({
      productId: 'prod_latte',
      productName: '冰拿铁',
      productImage: '/uploads/latte.jpg',
      basePriceCents: 2600,
      quantity: 2,
      groups: baseGroups,
      selectedOptionItemIds: ['opt_l', 'opt_ice', 'opt_coconut', 'opt_shot', 'opt_cream'],
    });

    // 2600 + 300 + 0 + 300 + 400 + 300 = 3900 * 2 = 7800
    expect(item.unitBasePriceCents).toBe(2600);
    expect(item.unitOptionsDeltaCents).toBe(1300);
    expect(item.lineTotalCents).toBe(7800);
    expect(item.optionsSnapshot).toHaveLength(5);

    const order = calculateOrderPricing([item]);
    expect(order.totalCents).toBe(7800);
    expect(order.itemCount).toBe(2);
    expect(formatCents(order.totalCents)).toBe('78.00');
  });

  it('rejects missing required option group', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_latte',
        productName: '冰拿铁',
        productImage: null,
        basePriceCents: 2600,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m'],
      }),
    ).toThrow(/必选规格/);
  });

  it('rejects sold out ingredient option', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_latte',
        productName: '冰拿铁',
        productImage: null,
        basePriceCents: 2600,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m', 'opt_ice', 'opt_oat'],
      }),
    ).toThrow(/已估清/);
  });

  it('rejects product-excluded option item', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_coldbrew',
        productName: '冷萃',
        productImage: null,
        basePriceCents: 2800,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m', 'opt_hot'],
      }),
    ).toThrow(/不支持该规格选项/);
  });

  it('rejects exceeding maxSelect for multiple choice group', () => {
    expect(() =>
      validateAndPriceCartItem({
        productId: 'prod_latte',
        productName: '冰拿铁',
        productImage: null,
        basePriceCents: 2600,
        quantity: 1,
        groups: baseGroups,
        selectedOptionItemIds: ['opt_m', 'opt_ice', 'opt_shot', 'opt_cream', 'opt_syrup'],
      }),
    ).toThrow(/最多可选/);
  });
});