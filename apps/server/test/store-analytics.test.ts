import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, customers, orderItems, orders } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
import { getBizDate } from '../src/lib/time.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminStoreRoutes } from '../src/routes/admin-store.js';
import { PrinterService } from '../src/services/printer.js';
import { WechatService } from '../src/services/wechat.js';

describe('admin store settings and analytics', () => {
  it('computes revenue, cups, top products, hourly distribution, and generates store QR', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({ UPLOAD_DIR: '/tmp/xcoffee-test-qr', MOCK_WX_LOGIN: 'true' });
    const wechat = new WechatService(config);
    const printer = new PrinterService(db, new SseHub(), { retryDelaysMs: [1] });

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminStoreRoutes({ db, config, wechat, printer }));

    try {
      const loginRes = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      });
      const token = ((await loginRes.json()) as { token: string }).token;

      // Insert 1 completed order and 1 refunded order (refunded must be excluded from revenue)
      const now = Date.now();
      const today = getBizDate(now);
      db.insert(customers).values({ id: 'c1', openid: 'op1', createdAt: now }).run();
      db.insert(orders)
        .values([
          {
            id: 'o_done',
            orderNo: 'XC_A1',
            storeId: DEFAULT_STORE_ID,
            customerId: 'c1',
            bizDate: today,
            pickupCode: 'A001',
            diningType: 'TAKEAWAY',
            status: 'COMPLETED',
            totalCents: 6000,
            paidCents: 6000,
            itemCount: 2,
            paymentProvider: 'MOCK',
            paidAt: now,
            expiresAt: now,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'o_ref',
            orderNo: 'XC_A2',
            storeId: DEFAULT_STORE_ID,
            customerId: 'c1',
            bizDate: today,
            pickupCode: 'A002',
            diningType: 'DINE_IN',
            status: 'REFUNDED',
            totalCents: 3000,
            paidCents: 3000,
            refundedCents: 3000,
            itemCount: 1,
            paymentProvider: 'MOCK',
            paidAt: now,
            expiresAt: now,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      db.insert(orderItems)
        .values({
          id: 'oi_a1',
          orderId: 'o_done',
          productId: 'prod_latte',
          productNameSnapshot: '招牌澳白拿铁',
          unitBasePriceCents: 3000,
          unitOptionsDeltaCents: 0,
          optionsSnapshotJson: '[]',
          quantity: 2,
          lineTotalCents: 6000,
        })
        .run();

      const statsRes = await app.request('/api/admin/analytics/overview?range=today', {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(statsRes.status).toBe(200);
      const stats = (await statsRes.json()) as {
        revenueCents: number;
        orderCount: number;
        totalCups: number;
        avgOrderCents: number;
        topProducts: Array<{ productName: string; cups: number }>;
        hourlyCups: Array<{ hour: number; cups: number }>;
      };
      expect(stats.revenueCents).toBe(6000);
      expect(stats.orderCount).toBe(1);
      expect(stats.totalCups).toBe(2);
      expect(stats.avgOrderCents).toBe(6000);
      expect(stats.topProducts[0]).toMatchObject({ productName: '招牌澳白拿铁', cups: 2 });
      expect(stats.hourlyCups).toHaveLength(24);

      const qrRes = await app.request('/api/admin/store/qrcode', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(qrRes.status).toBe(200);
      expect(((await qrRes.json()) as { qrCodeUrl: string }).qrCodeUrl).toMatch(/^\/uploads\/store-qr-/);
    } finally {
      close();
    }
  });
});
