import { clearToken, getToken, request, setToken } from './api';

export type MpCustomer = {
  id: string;
  nickname: string | null;
  avatarUrl: string | null;
};

function readCachedCustomer(): MpCustomer {
  const raw = wx.getStorageSync('xcoffee.mp.customer');
  if (raw && typeof raw === 'object' && 'id' in (raw as object)) {
    return raw as MpCustomer;
  }
  return { id: '', nickname: '咖啡爱好者', avatarUrl: null };
}

export async function ensureLogin(): Promise<{ token: string; customer: MpCustomer }> {
  const existing = getToken();
  if (existing) {
    return {
      token: existing,
      customer: readCachedCustomer(),
    };
  }

  const code = await new Promise<string>((resolve, reject) => {
    wx.login({
      success: (res: { code?: string }) => {
        if (res.code) resolve(res.code);
        else reject(new Error('wx.login 未返回 code'));
      },
      fail: (err: { errMsg?: string }) => reject(new Error(err.errMsg || 'wx.login 失败')),
    });
  });

  const data = await request<{ token: string; customer: MpCustomer }>('/api/mp/auth/login', {
    method: 'POST',
    data: { code },
  });
  setToken(data.token);
  wx.setStorageSync('xcoffee.mp.customer', data.customer);
  return data;
}

export function logoutLocal(): void {
  clearToken();
  wx.removeStorageSync('xcoffee.mp.customer');
}
