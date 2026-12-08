export type StaffRole = 'MANAGER' | 'BARISTA';
export type DiningType = 'DINE_IN' | 'TAKEAWAY';
export type SelectionType = 'SINGLE' | 'MULTIPLE';
export type PaymentProviderType = 'WECHAT_V3' | 'MOCK';
export type PrinterVendor = 'FEIE' | 'XPYUN' | 'MOCK_PREVIEW';
export type PrinterType = 'LABEL_CUP' | 'RECEIPT';
export type PrintJobStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID_WAITING'
  | 'MAKING'
  | 'READY_FOR_PICKUP'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REFUNDING'
  | 'REFUNDED';

export interface OptionItemRule {
  id: string;
  name: string;
  priceDeltaCents: number;
  isSoldOut: boolean;
}

export interface OptionGroupRule {
  id: string;
  name: string;
  selectionType: SelectionType;
  isRequired: boolean;
  maxSelect: number;
  excludedItemIds: string[];
  items: OptionItemRule[];
}

export interface OptionItemSnapshot {
  groupId: string;
  groupName: string;
  itemId: string;
  itemName: string;
  deltaCents: number;
}

export interface PricedOrderItem {
  productId: string;
  productNameSnapshot: string;
  productImageSnapshot: string | null;
  unitBasePriceCents: number;
  unitOptionsDeltaCents: number;
  optionsSnapshot: OptionItemSnapshot[];
  quantity: number;
  lineTotalCents: number;
}

export interface OrderPricingResult {
  items: PricedOrderItem[];
  totalCents: number;
  itemCount: number;
}

export interface CupLabelPayload {
  orderNo: string;
  pickupCode: string;
  cupIndex: number;
  totalCups: number;
  diningType: DiningType;
  productName: string;
  optionsText: string;
  remark: string | null;
  paidAtText: string;
}

export interface ReceiptPayload {
  storeName: string;
  orderNo: string;
  pickupCode: string;
  diningType: DiningType;
  totalCents: number;
  itemCount: number;
  remark: string | null;
  paidAtText: string;
  lines: Array<{
    productName: string;
    optionsText: string;
    quantity: number;
    lineTotalCents: number;
  }>;
}