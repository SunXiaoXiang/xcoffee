import type { OrderStatus } from '@xcoffee/shared';
import type { PosColumnStatus, PosOrder } from './pos-types';

export const POS_COLUMNS: Array<{ status: PosColumnStatus; title: string }> = [
  { status: 'PAID_WAITING', title: '待制作' },
  { status: 'MAKING', title: '制作中' },
  { status: 'READY_FOR_PICKUP', title: '待取餐' },
];

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PAID_WAITING: 'MAKING',
  MAKING: 'READY_FOR_PICKUP',
  READY_FOR_PICKUP: 'COMPLETED',
};

const ADVANCE_LABEL: Partial<Record<OrderStatus, string>> = {
  PAID_WAITING: '开始制作',
  MAKING: '出杯待取',
  READY_FOR_PICKUP: '完成取餐',
};

export function nextStatusFor(status: OrderStatus): OrderStatus | null {
  return NEXT_STATUS[status] ?? null;
}

export function advanceLabelFor(status: OrderStatus): string | null {
  return ADVANCE_LABEL[status] ?? null;
}

export function groupOrdersByColumn(orders: PosOrder[]): Record<PosColumnStatus, PosOrder[]> {
  const buckets: Record<PosColumnStatus, PosOrder[]> = {
    PAID_WAITING: [],
    MAKING: [],
    READY_FOR_PICKUP: [],
  };
  for (const order of orders) {
    if (order.status === 'PAID_WAITING' || order.status === 'MAKING' || order.status === 'READY_FOR_PICKUP') {
      buckets[order.status].push(order);
    }
  }
  return buckets;
}

export function upsertOrder(orders: PosOrder[], next: PosOrder): PosOrder[] {
  const idx = orders.findIndex((o) => o.id === next.id);
  if (idx === -1) return [...orders, next].sort(byPaidAt);
  const copy = orders.slice();
  copy[idx] = next;
  return copy.sort(byPaidAt);
}

export function removeCompletedFromBoard(orders: PosOrder[], orderId: string, status: OrderStatus): PosOrder[] {
  if (status === 'COMPLETED' || status === 'REFUNDED' || status === 'CANCELLED' || status === 'REFUNDING') {
    return orders.filter((o) => o.id !== orderId);
  }
  return orders;
}

export function applyPrintStatus(
  orders: PosOrder[],
  orderId: string,
  status: PosOrder['latestPrintStatus'],
): PosOrder[] {
  return orders.map((o) => (o.id === orderId ? { ...o, latestPrintStatus: status } : o));
}

export function newOrderVoiceText(pickupCode: string | null | undefined): string {
  const code = pickupCode?.trim() || '未知';
  return `新订单，取餐号 ${code}`;
}

function byPaidAt(a: PosOrder, b: PosOrder): number {
  return (a.paidAt ?? 0) - (b.paidAt ?? 0);
}
