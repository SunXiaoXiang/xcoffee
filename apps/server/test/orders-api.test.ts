import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, stores } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminOrderRoutes } from '../src/routes/admin-orders.js';
import { createMpAuthRoutes } from '../src/routes/mp-auth.js';
import { createMpRoutes } from '../src/routes/mp-orders.js';
import { createWebhookRoutes } from '../src/routes/webhooks.js';
import { BusinessError, OrderLifecycleService } from '../src/services/order-lifecycle.js';
import { createPaymentProvider, type PaymentProvider } from '../src/services/payment.js';
import { PrinterService } from '../src/services/printer.js';
import { WechatService } from '../src/services/wechat.js';

function withRefundBehavior(
  base: PaymentProvider,
  refundOrder: PaymentProvider['refundOrder'],
): PaymentProvider {
  return {
    mode: base.mode,
    createJsapiPayment: (params) => base.createJsapiPayment(params),
    verifyAndParseWebhook: (headers, rawBody) => base.verifyAndParseWebhook(headers, rawBody),
    queryOrderPayment: (orderNo) => base.queryOrderPayment(orderNo),
    refundOrder,
  };
}

describe('MP and Admin orders API end-to-end', () => {
  it('completes bootstrap -> order -> mock pay -> barista advance -> customer isolation -> manager refund', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    db.update(stores)
      .set({ businessHoursJson: JSON.stringify({ start: '00:00', end: '23:59' }) })
      .where(eq(stores.id, DEFAULT_STORE_ID))
      .run();

    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const sse = new SseHub();
    const payment = createPaymentProvider(config);
    const printer = new PrinterService(db, sse, { retryDelaysMs: [1, 1] });
    const wechat = new WechatService(config);
    const lifecycle = new OrderLifecycleService({ db, sqlite, payment, printer, wechat, sse });

    const app = new Hono();
    app.onError((err, c) => {
      if (err instanceof BusinessError) return c.json({ error: err.message }, err.statusCode);
      return c.json({ error: err.message }, 500);
    });
    app.route('/api/mp/auth', createMpAuthRoutes({ db, config, wechat }));
    app.route('/api/mp', createMpRoutes({ db, config, lifecycle, payment }));
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminOrderRoutes({ db, config, lifecycle, printer, sse }));
    app.route('/api/webhooks', createWebhookRoutes({ payment, lifecycle }));

    try {
      const loginMp = async (code: string) => {
        const res = await app.request('/api/mp/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code }),
        });
        return ((await res.json()) as { token: string }).token;
      };
      const loginStaff = async (username: string, password: string) => {
        const res = await app.request('/api/admin/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        return ((await res.json()) as { token: string }).token;
      };

      const cust1Token = await loginMp('wx_u1');
      const cust2Token = await loginMp('wx_u2');
      const baristaToken = await loginStaff('barista', 'barista123');
      const mgrToken = await loginStaff('admin', 'admin123');

      // Bootstrap
      const boot = await app.request('/api/mp/bootstrap');
      expect(boot.status).toBe(200);
      const bootData = (await boot.json()) as { waitingCups: number; categories: unknown[] };
      expect(bootData.waitingCups).toBe(0);
      expect(bootData.categories.length).toBeGreaterThan(0);

      // Customer 1 creates order
      const createRes = await app.request('/api/mp/orders', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${cust1Token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          diningType: 'TAKEAWAY',
          subscribeGranted: true,
          items: [{ productId: 'prod_croissant', quantity: 2, optionItemIds: [] }],
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { order: { id: string; totalCents: number } };
      expect(created.order.totalCents).toBe(3600);

      // Customer 2 cannot view Customer 1's order
      const crossView = await app.request(`/api/mp/orders/${created.order.id}`, {
        headers: { authorization: `Bearer ${cust2Token}` },
      });
      expect(crossView.status).toBe(404);

      // Customer 1 pays via mock-pay
      const payRes = await app.request(`/api/mp/orders/${created.order.id}/mock-pay`, {
        method: 'POST',
        headers: { authorization: `Bearer ${cust1Token}` },
      });
      expect(payRes.status).toBe(200);

      // Barista sees active order & advances status
      const activeRes = await app.request('/api/admin/orders/active', {
        headers: { authorization: `Bearer ${baristaToken}` },
      });
      const activeData = (await activeRes.json()) as { orders: Array<{ id: string; pickupCode: string }> };
      expect(activeData.orders).toHaveLength(1);
      expect(activeData.orders[0].pickupCode).toBe('A001');

      const makingRes = await app.request(`/api/admin/orders/${created.order.id}/status`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'MAKING' }),
      });
      expect(makingRes.status).toBe(200);

      // Barista blocked from refunding (403); Manager succeeds
      const baristaRefund = await app.request(`/api/admin/orders/${created.order.id}/refund`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason: '测试' }),
      });
      expect(baristaRefund.status).toBe(403);

      const mgrRefund = await app.request(`/api/admin/orders/${created.order.id}/refund`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${mgrToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason: '顾客改主意' }),
      });
      expect(mgrRefund.status).toBe(200);
    } finally {
      close();
    }
  });

  it('returns 500 when closed-store auto-refund fails so WeChat retries, and 200 on idempotent skip', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    db.update(stores)
      .set({ businessHoursJson: JSON.stringify({ start: '00:00', end: '23:59' }) })
      .where(eq(stores.id, DEFAULT_STORE_ID))
      .run();

    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const sse = new SseHub();
    const payment = withRefundBehavior(createPaymentProvider(config), async () => ({
      success: false,
      refundId: '',
      errorMessage: 'gateway down',
    }));
    const printer = new PrinterService(db, sse, { retryDelaysMs: [1, 1] });
    const wechat = new WechatService(config);
    const lifecycle = new OrderLifecycleService({ db, sqlite, payment, printer, wechat, sse });

    const app = new Hono();
    app.onError((err, c) => {
      if (err instanceof BusinessError) return c.json({ error: err.message }, err.statusCode);
      return c.json({ error: err.message }, 500);
    });
    app.route('/api/mp/auth', createMpAuthRoutes({ db, config, wechat }));
    app.route('/api/mp', createMpRoutes({ db, config, lifecycle, payment }));
    app.route('/api/webhooks', createWebhookRoutes({ payment, lifecycle }));

    try {
      const loginRes = await app.request('/api/mp/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'wx_u_refund' }),
      });
      const token = ((await loginRes.json()) as { token: string }).token;

      const createRes = await app.request('/api/mp/orders', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          diningType: 'TAKEAWAY',
          subscribeGranted: false,
          items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as {
        order: { id: string; orderNo: string; totalCents: number };
      };

      expect(lifecycle.expireOverdueOrders(Date.now() + 20 * 60 * 1000)).toBe(1);
      db.update(stores).set({ isOpen: 0 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();

      const failWebhook = await app.request('/api/webhooks/wechat-pay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderNo: created.order.orderNo,
          paidCents: created.order.totalCents,
          transactionId: 'tx_late_closed_fail',
        }),
      });
      expect(failWebhook.status).toBe(500);
      expect(await failWebhook.json()).toEqual({
        code: 'FAIL',
        message: 'auto refund pending retry',
      });

      const skipWebhook = await app.request('/api/webhooks/wechat-pay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderNo: created.order.orderNo,
          paidCents: created.order.totalCents,
          transactionId: 'tx_late_closed_fail',
        }),
      });
      // Staff/auto REFUNDING without completed refund: processed:false autoRefunded:false still 500
      // After first failure the order stays REFUNDING with AUTO_REFUND_REASON, so retry should also 500.
      expect(skipWebhook.status).toBe(500);
    } finally {
      close();
    }
  });

  it('acks duplicate pay / staff REFUNDING skip with HTTP 200 (missing autoRefunded is not a retry failure)', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    db.update(stores)
      .set({ businessHoursJson: JSON.stringify({ start: '00:00', end: '23:59' }) })
      .where(eq(stores.id, DEFAULT_STORE_ID))
      .run();

    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const sse = new SseHub();
    const payment = createPaymentProvider(config);
    const printer = new PrinterService(db, sse, { retryDelaysMs: [1, 1] });
    const wechat = new WechatService(config);
    const lifecycle = new OrderLifecycleService({ db, sqlite, payment, printer, wechat, sse });

    const app = new Hono();
    app.onError((err, c) => {
      if (err instanceof BusinessError) return c.json({ error: err.message }, err.statusCode);
      return c.json({ error: err.message }, 500);
    });
    app.route('/api/mp/auth', createMpAuthRoutes({ db, config, wechat }));
    app.route('/api/mp', createMpRoutes({ db, config, lifecycle, payment }));
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminOrderRoutes({ db, config, lifecycle, printer, sse }));
    app.route('/api/webhooks', createWebhookRoutes({ payment, lifecycle }));

    try {
      const mpLogin = await app.request('/api/mp/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'wx_dup' }),
      });
      const custToken = ((await mpLogin.json()) as { token: string }).token;
      const mgrLogin = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      });
      const mgrToken = ((await mgrLogin.json()) as { token: string }).token;

      const createRes = await app.request('/api/mp/orders', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${custToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          diningType: 'TAKEAWAY',
          subscribeGranted: false,
          items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
        }),
      });
      const created = (await createRes.json()) as {
        order: { id: string; orderNo: string; totalCents: number };
      };

      const payRes = await app.request(`/api/mp/orders/${created.order.id}/mock-pay`, {
        method: 'POST',
        headers: { authorization: `Bearer ${custToken}` },
      });
      expect(payRes.status).toBe(200);

      const dup = await app.request('/api/webhooks/wechat-pay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderNo: created.order.orderNo,
          paidCents: created.order.totalCents,
          transactionId: 'tx_dup',
        }),
      });
      expect(dup.status).toBe(200);
      expect(await dup.json()).toEqual({ code: 'SUCCESS', message: '成功' });

      // Staff-initiated REFUNDING: payment-success must ack 200 (processed:false, no autoRefunded)
      const refunding = await app.request(`/api/admin/orders/${created.order.id}/refund`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${mgrToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason: '顾客改主意' }),
      });
      expect(refunding.status).toBe(200);

      const staffSkip = await app.request('/api/webhooks/wechat-pay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orderNo: created.order.orderNo,
          paidCents: created.order.totalCents,
          transactionId: 'tx_after_staff_refund',
        }),
      });
      expect(staffSkip.status).toBe(200);
      expect(await staffSkip.json()).toEqual({ code: 'SUCCESS', message: '成功' });
    } finally {
      close();
    }
  });
});
