import type { OrderStatus } from './types.js';

const BARISTA_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING_PAYMENT: [],
  PAID_WAITING: ['MAKING'],
  MAKING: ['READY_FOR_PICKUP'],
  READY_FOR_PICKUP: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  REFUNDING: [],
  REFUNDED: [],
};

const REFUNDABLE_STATUSES = new Set<OrderStatus>([
  'PAID_WAITING',
  'MAKING',
  'READY_FOR_PICKUP',
  'COMPLETED',
]);

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return BARISTA_TRANSITIONS[from].includes(to);
}

export function canRefundOrderStatus(status: OrderStatus): boolean {
  return REFUNDABLE_STATUSES.has(status);
}

export function canCancelOrderStatus(status: OrderStatus): boolean {
  return status === 'PENDING_PAYMENT';
}