declare const wx: {
  request: (options: Record<string, unknown>) => void;
  login: (options: Record<string, unknown>) => void;
  getStorageSync: (key: string) => unknown;
  setStorageSync: (key: string, value: unknown) => void;
  removeStorageSync: (key: string) => void;
  showToast: (options: Record<string, unknown>) => void;
  showLoading: (options: Record<string, unknown>) => void;
  hideLoading: () => void;
  navigateTo: (options: Record<string, unknown>) => void;
  switchTab: (options: Record<string, unknown>) => void;
  requestPayment: (options: Record<string, unknown>) => void;
  requestSubscribeMessage: (options: Record<string, unknown>) => void;
  makePhoneCall: (options: Record<string, unknown>) => void;
  stopPullDownRefresh: () => void;
};

declare function App(options: Record<string, unknown>): void;
declare function Page(options: Record<string, unknown>): void;
declare function getApp<T = Record<string, unknown>>(): T;
