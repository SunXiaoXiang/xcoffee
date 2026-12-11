import { describe, expect, it } from 'vitest';
import {
  canCancelOrder,
  isActiveOrder,
  progressIndex,
} from '../miniprogram/utils/order-status';

describe('order status helpers', () => {
  it('maps progress steps and active/cancel rules', () => {
    expect(progressIndex('PAID_WAITING')).toBe(0);
    expect(progressIndex('READY_FOR_PICKUP')).toBe(2);
    expect(progressIndex('CANCELLED')).toBe(-1);
    expect(isActiveOrder('MAKING')).toBe(true);
    expect(isActiveOrder('COMPLETED')).toBe(false);
    expect(canCancelOrder('PENDING_PAYMENT')).toBe(true);
    expect(canCancelOrder('PAID_WAITING')).toBe(false);
  });
});
