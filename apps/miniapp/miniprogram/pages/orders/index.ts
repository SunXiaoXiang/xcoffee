import { request } from '../../utils/api';
import { ensureLogin } from '../../utils/auth';
import { cartLineKey, type CartLine } from '../../utils/cart';
import { formatCents } from '../../utils/money';
import { isActiveOrder, ORDER_STATUS_LABEL, type MpOrderStatus } from '../../utils/order-status';

type OrderRow = {
  id: string;
  pickupCode: string | null;
  status: MpOrderStatus;
  totalCents: number;
  items: Array<{
    productId: string;
    productName: string;
    quantity: number;
    options: Array<{ itemId: string; itemName: string }>;
    unitBasePriceCents: number;
    unitOptionsDeltaCents: number;
  }>;
};

Page({
  data: {
    loading: true,
    orders: [] as Array<{
      id: string;
      pickupCode: string | null;
      statusLabel: string;
      summary: string;
      totalText: string;
      canReorder: boolean;
      active: boolean;
    }>,
    rawOrders: [] as OrderRow[],
  },

  onShow() {
    void this.loadOrders();
  },

  onPullDownRefresh() {
    void this.loadOrders().finally(() => wx.stopPullDownRefresh());
  },

  async loadOrders() {
    this.setData({ loading: true });
    try {
      await ensureLogin();
      const data = await request<{ orders: OrderRow[] }>('/api/mp/orders', { auth: true });
      const sorted = [...data.orders].sort((a, b) => {
        const aActive = isActiveOrder(a.status) ? 0 : 1;
        const bActive = isActiveOrder(b.status) ? 0 : 1;
        return aActive - bActive;
      });
      this.setData({
        rawOrders: sorted,
        orders: sorted.map((o) => ({
          id: o.id,
          pickupCode: o.pickupCode,
          statusLabel: ORDER_STATUS_LABEL[o.status] || o.status,
          summary: o.items.map((i) => `${i.productName}×${i.quantity}`).join('、'),
          totalText: formatCents(o.totalCents),
          canReorder: o.status !== 'PENDING_PAYMENT',
          active: isActiveOrder(o.status),
        })),
        loading: false,
      });
    } catch (err) {
      this.setData({ loading: false });
      wx.showToast({ title: err instanceof Error ? err.message : '加载失败', icon: 'none' });
    }
  },

  onOpen(e: { currentTarget: { dataset: { id: string } } }) {
    wx.navigateTo({ url: `/pages/order-detail/index?id=${e.currentTarget.dataset.id}` });
  },

  onReorder(e: { currentTarget: { dataset: { id: string } } }) {
    const order = this.data.rawOrders.find((o) => o.id === e.currentTarget.dataset.id);
    if (!order) return;
    const cart: CartLine[] = order.items.map((item) => {
      const optionItemIds = item.options.map((o) => o.itemId);
      return {
        key: cartLineKey(item.productId, optionItemIds),
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        unitPriceCents: item.unitBasePriceCents + item.unitOptionsDeltaCents,
        optionItemIds,
        optionsText: item.options.map((o) => o.itemName).join(' / '),
        soldOut: false,
      };
    });
    getApp().globalData.cart = cart;
    wx.switchTab({ url: '/pages/menu/index' });
    wx.showToast({ title: '已加入购物袋', icon: 'success' });
  },
});
