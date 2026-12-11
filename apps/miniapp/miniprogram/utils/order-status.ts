export type MpOrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID_WAITING'
  | 'MAKING'
  | 'READY_FOR_PICKUP'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUNDING'
  | 'REFUNDED';

export const ORDER_STATUS_LABEL: Record<MpOrderStatus, string> = {
  PENDING_PAYMENT: '待支付',
  PAID_WAITING: '待制作',
  MAKING: '制作中',
  READY_FOR_PICKUP: '待取餐',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
};

/** Four-step customer progress: paid → making → ready → done */
export const PROGRESS_STEPS = [
  { key: 'PAID_WAITING', label: '已下单' },
  { key: 'MAKING', label: '制作中' },
  { key: 'READY_FOR_PICKUP', label: '待取餐' },
  { key: 'COMPLETED', label: '已完成' },
] as const;

export function progressIndex(status: MpOrderStatus): number {
  switch (status) {
    case 'PAID_WAITING':
      return 0;
    case 'MAKING':
      return 1;
    case 'READY_FOR_PICKUP':
      return 2;
    case 'COMPLETED':
      return 3;
    default:
      return -1;
  }
}

export function isActiveOrder(status: MpOrderStatus): boolean {
  return (
    status === 'PENDING_PAYMENT' ||
    status === 'PAID_WAITING' ||
    status === 'MAKING' ||
    status === 'READY_FOR_PICKUP'
  );
}

export function canCancelOrder(status: MpOrderStatus): boolean {
  return status === 'PENDING_PAYMENT';
}
