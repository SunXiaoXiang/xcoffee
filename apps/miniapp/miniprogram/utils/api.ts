import { API_BASE } from '../config';

const TOKEN_KEY = 'xcoffee.mp.token';

export function getToken(): string {
  try {
    const value = wx.getStorageSync(TOKEN_KEY);
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

export function setToken(token: string): void {
  wx.setStorageSync(TOKEN_KEY, token);
}

export function clearToken(): void {
  wx.removeStorageSync(TOKEN_KEY);
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  data?: unknown;
  auth?: boolean;
};

export function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', data, auth = false } = options;
  const header: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (auth) {
    const token = getToken();
    if (token) header.Authorization = `Bearer ${token}`;
  }

  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}${path}`,
      method,
      data,
      header,
      success(res: { statusCode?: number; data?: unknown }) {
        const status = res.statusCode || 0;
        const body = res.data as { error?: string } & T;
        if (status >= 200 && status < 300) {
          resolve(body as T);
          return;
        }
        reject(new Error(body?.error || `请求失败（${status}）`));
      },
      fail(err: { errMsg?: string }) {
        reject(new Error(err.errMsg || '网络错误'));
      },
    });
  });
}
