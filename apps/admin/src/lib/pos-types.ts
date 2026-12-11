import type { DiningType, OptionItemSnapshot, OrderStatus, PrintJobStatus } from '@xcoffee/shared';

export interface PosOrderItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  lineTotalCents: number;
  options: OptionItemSnapshot[];
}

export interface PosOrder {
  id: string;
  orderNo: string;
  status: OrderStatus;
  diningType: DiningType;
  pickupCode: string | null;
  customerRemark: string | null;
  totalCents: number;
  paidAt: number | null;
  latestPrintStatus: PrintJobStatus | null;
  items: PosOrderItem[];
}

export type PosColumnStatus = 'PAID_WAITING' | 'MAKING' | 'READY_FOR_PICKUP';

export interface PrintJobRow {
  id: string;
  orderId: string;
  jobType: 'LABEL_CUP' | 'RECEIPT';
  status: PrintJobStatus;
  payload: unknown;
  errorMessage: string | null;
  createdAt: number;
}

export interface CatalogProduct {
  id: string;
  name: string;
  isSoldOut: boolean;
}

export interface CatalogOptionItem {
  id: string;
  groupId: string;
  name: string;
  isSoldOut: boolean;
}

export interface CatalogOptionGroup {
  id: string;
  name: string;
  items: CatalogOptionItem[];
}

export interface CatalogSnapshot {
  products: CatalogProduct[];
  optionGroups: CatalogOptionGroup[];
}
