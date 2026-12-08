import { describe, expect, it } from 'vitest';
import {
  canCancelOrderStatus,
  canRefundOrderStatus,
  canTransitionOrderStatus,
} from '../src/state-machine.js';

describe('order state machine', () => {
  it('allows valid barista forward transitions', () => {
    expect(canTransitionOrderStatus('PAID_WAITING', 'MAKING')).toBe(true);
    expect(canTransitionOrderStatus('MAKING', 'READY_FOR_PICKUP')).toBe(true);
    expect(canTransitionOrderStatus('READY_FOR_PICKUP', 'COMPLETED')).toBe(true);
  });

  it('rejects skipping or backward transitions', () => {
    expect(canTransitionOrderStatus('PENDING_PAYMENT', 'MAKING')).toBe(false);
    expect(canTransitionOrderStatus('PAID_WAITING', 'COMPLETED')).toBe(false);
    expect(canTransitionOrderStatus('COMPLETED', 'MAKING')).toBe(false);
    expect(canTransitionOrderStatus('CANCELLED', 'MAKING')).toBe(false);
  });

  it('validates refund and cancel eligibility', () => {
    expect(canRefundOrderStatus('PAID_WAITING')).toBe(true);
    expect(canRefundOrderStatus('MAKING')).toBe(true);
    expect(canRefundOrderStatus('READY_FOR_PICKUP')).toBe(true);
    expect(canRefundOrderStatus('COMPLETED')).toBe(true);
    expect(canRefundOrderStatus('PENDING_PAYMENT')).toBe(false);
    expect(canRefundOrderStatus('REFUNDED')).toBe(false);

    expect(canCancelOrderStatus('PENDING_PAYMENT')).toBe(true);
    expect(canCancelOrderStatus('PAID_WAITING')).toBe(false);
  });
});