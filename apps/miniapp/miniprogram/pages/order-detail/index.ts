import { request } from '../../utils/api';
import { ensureLogin } from '../../utils/auth';
import { formatCents } from '../../utils/money';
import {
  canCancelOrder,
  ORDER_STATUS_LABEL,
  PROGRESS_STEPS,
  progressIndex,
  type MpOrderStatus,
} from '../../utils/order-status';

type DetailOrder = {
  id: string;
  pickupCode: string | null;
  status: MpOrderStatus;
  totalCents: number;
  aheadWaitingCups?: number;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    lineTotalCents: number;
    options: Array<{ itemName: string }>;
  }>;
};

Page({
  data: {
    orderId: '',
    order: null as null | DetailOrder & {
      items: Array<{ id: string; productName: string; quantity: number; optionsText: string; lineText: string }>;
    },
    statusLabel: '',
    totalText: '',
    progress: -1,
    steps: PROGRESS_STEPS,
    canCancel: false,
  },

  timer: 0 as number,

  onLoad(query: { id?: string }) {
    if (!query.id) {
      wx.showToast({ title: '缺少订单', icon: 'none' });
      return;
    }
    this.setData({ orderId: query.id });
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 4000) as unknown as number;
  },

  onUnload() {
    if (this.timer) clearInterval(this.timer);
  },

  async refresh() {
    try {
      await ensureLogin();
      const data = await request<{ order: DetailOrder }>(`/api/mp/orders/${this.data.orderId}`, {
        auth: true,
      });
      const order = {
        ...data.order,
        items: data.order.items.map((i) => ({
          id: i.id,
          productName: i.productName,
          quantity: i.quantity,
          optionsText: i.options.map((o) => o.itemName).join(' / '),
          lineText: formatCents(i.lineTotalCents),
        })),
      };
      this.setData({
        order,
        statusLabel: ORDER_STATUS_LABEL[data.order.status],
        totalText: formatCents(data.order.totalCents),
        progress: progressIndex(data.order.status),
        canCancel: canCancelOrder(data.order.status),
      });
      if (!canCancelOrder(data.order.status) && progressIndex(data.order.status) >= 3) {
        if (this.timer) clearInterval(this.timer);
      }
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '加载失败', icon: 'none' });
    }
  },

  async onCancel() {
    try {
      await request(`/api/mp/orders/${this.data.orderId}/cancel`, { method: 'POST', auth: true });
      await this.refresh();
      wx.showToast({ title: '已取消', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '取消失败', icon: 'none' });
    }
  },
});
