import { DEFAULT_STORE_ID } from '../../config';
import { request } from '../../utils/api';
import { ensureLogin, type MpCustomer } from '../../utils/auth';

Page({
  data: {
    customer: { nickname: '咖啡爱好者' } as MpCustomer,
    store: {} as {
      name?: string;
      address?: string | null;
      phone?: string | null;
      businessHours?: { start: string; end: string };
    },
    hoursText: '--',
  },

  onShow() {
    void this.load();
  },

  async load() {
    try {
      const login = await ensureLogin();
      const boot = await request<{
        store: {
          name: string;
          address: string | null;
          phone: string | null;
          businessHours: { start: string; end: string };
        };
      }>(`/api/mp/bootstrap?storeId=${DEFAULT_STORE_ID}`);
      this.setData({
        customer: login.customer,
        store: boot.store,
        hoursText: `${boot.store.businessHours.start} - ${boot.store.businessHours.end}`,
      });
    } catch (err) {
      wx.showToast({ title: err instanceof Error ? err.message : '加载失败', icon: 'none' });
    }
  },

  onCall() {
    const phone = this.data.store.phone;
    if (!phone) return;
    wx.makePhoneCall({ phoneNumber: phone });
  },
});
