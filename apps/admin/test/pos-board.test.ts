import { describe, expect, it } from 'vitest';
import {
  advanceLabelFor,
  applyPrintStatus,
  groupOrdersByColumn,
  newOrderVoiceText,
  nextStatusFor,
  removeCompletedFromBoard,
  upsertOrder,
} from '../src/lib/pos-board';
import type { PosOrder } from '../src/lib/pos-types';

function order(partial: Partial<PosOrder> & Pick<PosOrder, 'id' | 'status'>): PosOrder {
  return {
    orderNo: partial.orderNo ?? `NO-${partial.id}`,
    diningType: partial.diningType ?? 'DINE_IN',
    pickupCode: partial.pickupCode ?? 'A001',
    customerRemark: partial.customerRemark ?? null,
    totalCents: partial.totalCents ?? 2800,
    paidAt: partial.paidAt ?? 1,
    latestPrintStatus: partial.latestPrintStatus ?? null,
    items: partial.items ?? [],
    ...partial,
  };
}

describe('pos board helpers', () => {
  it('maps advance transitions and labels for barista flow', () => {
    expect(nextStatusFor('PAID_WAITING')).toBe('MAKING');
    expect(nextStatusFor('MAKING')).toBe('READY_FOR_PICKUP');
    expect(nextStatusFor('READY_FOR_PICKUP')).toBe('COMPLETED');
    expect(nextStatusFor('COMPLETED')).toBeNull();
    expect(advanceLabelFor('PAID_WAITING')).toBe('开始制作');
  });

  it('groups active orders into three POS columns', () => {
    const buckets = groupOrdersByColumn([
      order({ id: '1', status: 'PAID_WAITING', paidAt: 2 }),
      order({ id: '2', status: 'MAKING', paidAt: 1 }),
      order({ id: '3', status: 'READY_FOR_PICKUP', paidAt: 3 }),
      order({ id: '4', status: 'COMPLETED', paidAt: 4 }),
    ]);
    expect(buckets.PAID_WAITING.map((o) => o.id)).toEqual(['1']);
    expect(buckets.MAKING.map((o) => o.id)).toEqual(['2']);
    expect(buckets.READY_FOR_PICKUP.map((o) => o.id)).toEqual(['3']);
  });

  it('upserts, drops completed, and applies print status', () => {
    const base = [order({ id: '1', status: 'PAID_WAITING', paidAt: 10 })];
    const updated = upsertOrder(base, order({ id: '1', status: 'MAKING', paidAt: 10 }));
    expect(updated[0]?.status).toBe('MAKING');

    const withPrint = applyPrintStatus(updated, '1', 'FAILED');
    expect(withPrint[0]?.latestPrintStatus).toBe('FAILED');

    expect(removeCompletedFromBoard(withPrint, '1', 'COMPLETED')).toEqual([]);
  });

  it('builds voice text for new orders', () => {
    expect(newOrderVoiceText('A012')).toBe('新订单，取餐号 A012');
    expect(newOrderVoiceText(null)).toBe('新订单，取餐号 未知');
  });
});
