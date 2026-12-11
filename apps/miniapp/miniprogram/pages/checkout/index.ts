import { request } from '../../utils/api';
import { ensureLogin } from '../../utils/auth';
import type { CartLine } from '../../utils/cart';
import { cartTotals } from '../../utils/cart';
import { formatCents } from '../../utils/money';

Page({
  data: {
    cart: [] as Array<CartLine & { lineText: string }>,
    diningType: 'DINE_IN',
    remark: '',
    remarkTags: ['少冰', '热一点', '去糖', '打包加杯套'],
    totalText: '¥0.00',
    paymentMode: 'mock',
    subscribeTemplateId: null as string | null,
    paying: false,
  },

  onShow() {
    const app = getApp<{
      globalData: {
        cart: CartLine[];
        diningType: string;
        bootstrap?: { paymentMode?: string; subscribeTemplateId?: string | null };
      };
    }>();
    const cart = (app.globalData.cart || []).map((l) => ({
      ...l,
      lineText: formatCents(l.unitPriceCents * l.quantity),
    }));
    const totals = cartTotals(app.globalData.cart || []);
    this.setData({
      cart,
      diningType: app.globalData.diningType || 'DINE_IN',
      totalText: formatCents(totals.totalCents),
      paymentMode: app.globalData.bootstrap?.paymentMode || 'mock',
      subscribeTemplateId: app.globalData.bootstrap?.subscribeTemplateId || null,
    });
    if (!cart.length) {
      wx.showToast({ title: '购物袋为空', icon: 'none' });
      setTimeout(() => wx.switchTab({ url: '/pages/menu/index' }), 400);
    }
  },

  onDining(e: { currentTarget: { dataset: { type: string } } }) {
    const diningType = e.currentTarget.dataset.type;
    this.setData({ diningType });
    getApp().globalData.diningType = diningType;
  },

  onTag(e: { currentTarget: { dataset: { tag: string } } }) {
    const tag = e.currentTarget.dataset.tag;
    const remark = this.data.remark.includes(tag) ? this.data.remark : `${this.data.remark} ${tag}`.trim();
    this.setData({ remark });
  },

  onRemark(e: { detail: { value: string } }) {
    this.setData({ remark: e.detail.value });
  },

  async maybeSubscribe(): Promise<boolean> {
    const tpl = this.data.subscribeTemplateId;
    if (!tpl) return false;
    return new Promise((resolve) => {
      wx.requestSubscribeMessage({
        tmplIds: [tpl],
        success: (res: Record<string, string>) => resolve(res[tpl] === 'accept'),
        fail: () => resolve(false),
      });
    });
  },

  async onPay() {
    if (this.data.paying || !this.data.cart.length) return;
    this.setData({ paying: true });
    try {
      await ensureLogin();
      const subscribeGranted = await this.maybeSubscribe();
      const created = await request<{
        order: { id: string; status: string };
        payment: Record<string, string>;
      }>('/api/mp/orders', {
        method: 'POST',
        auth: true,
        data: {
          diningType: this.data.diningType,
          customerRemark: this.data.remark || undefined,
          subscribeGranted,
          items: this.data.cart.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
            optionItemIds: l.optionItemIds,
          })),
        },
      });

      if (this.data.paymentMode === 'mock') {
        await request(`/api/mp/orders/${created.order.id}/mock-pay`, {
          method: 'POST',
          auth: true,
        });
      } else {
        const pay = created.payment;
        await new Promise<void>((resolve, reject) => {
          wx.requestPayment({
            timeStamp: pay.timeStamp,
            nonceStr: pay.nonceStr,
            package: pay.package,
            signType: pay.signType || 'RSA',
            paySign: pay.paySign,
            success: () => resolve(),
            fail: (err: { errMsg?: string }) => reject(new Error(err.errMsg || '支付取消')),
          });
        });
        await request(`/api/mp/orders/${created.order.id}/sync-payment`, {
          method: 'POST',
          auth: true,
        });
      }

      getApp().globalData.cart = [];
      wx.redirectTo({ url: `/pages/order-detail/index?id=${created.order.id}` });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '下单失败', icon: 'none' });
    } finally {
      this.setData({ paying: false });
    }
  },
});
