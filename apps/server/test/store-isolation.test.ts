import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import {
  DEFAULT_STORE_ID,
  categories,
  customers,
  optionGroups,
  optionItems,
  orders,
  printers,
  products,
  staffUsers,
  stores,
} from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { hashPassword } from '../src/lib/crypto.js';
import { SseHub } from '../src/lib/sse.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminCatalogRoutes } from '../src/routes/admin-catalog.js';
import { createAdminOrderRoutes } from '../src/routes/admin-orders.js';
import { createAdminStoreRoutes } from '../src/routes/admin-store.js';
import { createMpAuthRoutes } from '../src/routes/mp-auth.js';
import { createMpRoutes } from '../src/routes/mp-orders.js';
import { BusinessError, OrderLifecycleService } from '../src/services/order-lifecycle.js';
import { createPaymentProvider } from '../src/services/payment.js';
import { PrinterService } from '../src/services/printer.js';
import { WechatService } from '../src/services/wechat.js';

const OTHER_STORE = 'store_other';

describe('single-store write isolation by storeId', () => {
  it('blocks catalog/store/order mutations that target foreign-store rows', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const now = Date.now();

    db.insert(stores)
      .values({
        id: OTHER_STORE,
        name: '另一家店',
        bannersJson: '[]',
        isOpen: 1,
        businessHoursJson: '{"start":"08:00","end":"22:00"}',
        pickupPrefix: 'B',
        updatedAt: now,
      })
      .run();
    db.insert(categories)
      .values({ id: 'cat_other', storeId: OTHER_STORE, name: '外店分类', sortOrder: 1, isVisible: 1 })
      .run();
    db.insert(products)
      .values({
        id: 'prod_other',
        storeId: OTHER_STORE,
        categoryId: 'cat_other',
        name: '外店咖啡',
        basePriceCents: 2000,
        isAvailable: 1,
        isSoldOut: 0,
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(optionGroups)
      .values({
        id: 'grp_other',
        storeId: OTHER_STORE,
        name: '外店规格',
        selectionType: 'SINGLE',
        isRequired: 1,
        maxSelect: 1,
        sortOrder: 1,
      })
      .run();
    db.insert(optionItems)
      .values({
        id: 'opt_other',
        groupId: 'grp_other',
        name: '外店选项',
        priceDeltaCents: 0,
        isDefault: 1,
        isSoldOut: 0,
        sortOrder: 1,
      })
      .run();
    db.insert(printers)
      .values({
        id: 'printer_other',
        storeId: OTHER_STORE,
        name: '外店打印机',
        vendor: 'MOCK_PREVIEW',
        printerType: 'LABEL_CUP',
        configJson: '{}',
        autoPrint: 1,
        isEnabled: 1,
        updatedAt: now,
      })
      .run();
    db.insert(staffUsers)
      .values({
        id: 'staff_other',
        storeId: OTHER_STORE,
        username: 'other_mgr',
        passwordHash: hashPassword('other123'),
        displayName: '外店店长',
        role: 'MANAGER',
        isActive: 1,
        createdAt: now,
      })
      .run();
    db.insert(customers)
      .values({ id: 'cust_other', openid: 'op_other', createdAt: now })
      .run();
    db.insert(orders)
      .values({
        id: 'ord_other',
        orderNo: 'XC_OTHER_1',
        storeId: OTHER_STORE,
        customerId: 'cust_other',
        bizDate: '2026-12-10',
        pickupCode: 'B001',
        diningType: 'TAKEAWAY',
        status: 'PAID_WAITING',
        totalCents: 2000,
        paidCents: 2000,
        itemCount: 1,
        customerRemark: null,
        paymentProvider: 'MOCK',
        paidAt: now,
        expiresAt: now + 900_000,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const config = loadConfig({});
    const payment = createPaymentProvider(config);
    const sse = new SseHub();
    const wechat = new WechatService(config);
    const printer = new PrinterService(db, sse);
    const lifecycle = new OrderLifecycleService({ db, sqlite, payment, printer, wechat, sse });

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminCatalogRoutes({ db, config }));
    app.route('/api/admin', createAdminStoreRoutes({ db, config, wechat, printer }));
    app.route('/api/admin', createAdminOrderRoutes({ db, config, lifecycle, printer, sse }));

    try {
      const login = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      });
      const token = ((await login.json()) as { token: string }).token;
      const auth = {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      };

      const soldOut = await app.request('/api/admin/products/prod_other/sold-out', {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ isSoldOut: true }),
      });
      expect(soldOut.status).toBe(404);

      const optionSoldOut = await app.request('/api/admin/option-items/opt_other/sold-out', {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ isSoldOut: true }),
      });
      expect(optionSoldOut.status).toBe(404);

      const patchCat = await app.request('/api/admin/categories/cat_other', {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ name: '篡改' }),
      });
      expect(patchCat.status).toBe(404);

      const patchPrinter = await app.request('/api/admin/printers/printer_other', {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ name: '劫持打印机' }),
      });
      expect(patchPrinter.status).toBe(404);

      const patchStaff = await app.request('/api/admin/staff/staff_other', {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ displayName: '劫持员工' }),
      });
      expect(patchStaff.status).toBe(404);

      const advance = await app.request('/api/admin/orders/ord_other/status', {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ status: 'MAKING' }),
      });
      expect(advance.status).toBe(404);

      const refund = await app.request('/api/admin/orders/ord_other/refund', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ reason: '跨店退款' }),
      });
      expect(refund.status).toBe(404);

      // Same-store mutation still works
      const okToggle = await app.request(`/api/admin/products/prod_latte/sold-out`, {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ isSoldOut: true }),
      });
      expect(okToggle.status).toBe(200);

      const otherProd = db.select().from(products).all().find((p) => p.id === 'prod_other');
      expect(otherProd?.isSoldOut).toBe(0);
      expect(otherProd?.storeId).toBe(OTHER_STORE);

      const homeProd = db
        .select()
        .from(products)
        .all()
        .find((p) => p.id === 'prod_latte' && p.storeId === DEFAULT_STORE_ID);
      expect(homeProd?.isSoldOut).toBe(1);
    } finally {
      close();
    }
  });

  it('blocks customer mock-pay / cancel against foreign-store order ids', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const now = Date.now();

    db.insert(stores)
      .values({
        id: OTHER_STORE,
        name: '另一家店',
        bannersJson: '[]',
        isOpen: 1,
        businessHoursJson: '{"start":"00:00","end":"23:59"}',
        pickupPrefix: 'B',
        updatedAt: now,
      })
      .run();

    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const payment = createPaymentProvider(config);
    const sse = new SseHub();
    const wechat = new WechatService(config);
    const printer = new PrinterService(db, sse);
    const lifecycle = new OrderLifecycleService({ db, sqlite, payment, printer, wechat, sse });

    const app = new Hono();
    app.onError((err, c) => {
      if (err instanceof BusinessError) return c.json({ error: err.message }, err.statusCode);
      return c.json({ error: err.message }, 500);
    });
    app.route('/api/mp/auth', createMpAuthRoutes({ db, config, wechat }));
    app.route('/api/mp', createMpRoutes({ db, config, lifecycle, payment }));

    try {
      const login = await app.request('/api/mp/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'wx_iso_pay' }),
      });
      expect(login.status).toBe(200);
      const body = (await login.json()) as { token: string; customer: { id: string } };
      const auth = {
        authorization: `Bearer ${body.token}`,
        'content-type': 'application/json',
      };

      // Same customer owns a pending order that belongs to another store.
      db.insert(orders)
        .values({
          id: 'ord_other_pending',
          orderNo: 'XC_OTHER_PENDING',
          storeId: OTHER_STORE,
          customerId: body.customer.id,
          bizDate: '2026-12-10',
          pickupCode: null,
          diningType: 'TAKEAWAY',
          status: 'PENDING_PAYMENT',
          totalCents: 1800,
          paidCents: 0,
          itemCount: 1,
          customerRemark: null,
          paymentProvider: 'MOCK',
          expiresAt: now + 900_000,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const pay = await app.request('/api/mp/orders/ord_other_pending/mock-pay', {
        method: 'POST',
        headers: auth,
      });
      expect(pay.status).toBe(404);

      const cancel = await app.request('/api/mp/orders/ord_other_pending/cancel', {
        method: 'POST',
        headers: auth,
      });
      expect(cancel.status).toBe(404);

      const pending = db.select().from(orders).where(eq(orders.id, 'ord_other_pending')).get();
      expect(pending?.status).toBe('PENDING_PAYMENT');
      expect(pending?.paidCents).toBe(0);
      expect(pending?.storeId).toBe(OTHER_STORE);
    } finally {
      close();
    }
  });
});
