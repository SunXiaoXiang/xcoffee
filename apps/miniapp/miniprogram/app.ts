import { ensureLogin } from './utils/auth';

App({
  globalData: {
    diningType: 'DINE_IN' as 'DINE_IN' | 'TAKEAWAY',
    cart: [] as unknown[],
    bootstrap: null as unknown,
  },
  onLaunch() {
    void ensureLogin().catch((err: unknown) => {
      console.warn('[xcoffee] login deferred', err);
    });
  },
});
