import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, customers, orders, stores } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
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

describe('OrderLifecycleService', () => {
  const setup = async (paymentOverride?: PaymentProvider) => {
    const handle = createDatabase(':memory:');
    await seedDatabase(handle.db);
    // 放宽营业时段至全天，避免测试受当前时钟影响
    handle.db
      .update(stores)
      .set({ businessHoursJson: JSON.stringify({ start: '00:00', end: '23:59' }) })
      .where(eq(stores.id, DEFAULT_STORE_ID))
      .run();
    handle.db
      .insert(customers)
      .values({ id: 'cust_1', openid: 'mock_openid_1', createdAt: Date.now() })
      .run();

    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const sse = new SseHub();
    const payment = paymentOverride ?? createPaymentProvider(config);
    const printer = new PrinterService(handle.db, sse, { retryDelaysMs: [1, 1] });
    const wechat = new WechatService(config);
    const svc = new OrderLifecycleService({
      db: handle.db,
      sqlite: handle.sqlite,
      payment,
      printer,
      wechat,
      sse,
    });
    return { ...handle, svc, sse };
  };

  it('prices order authoritatively, allocates sequential pickup codes idempotently, and computes waiting cups', async () => {
    const { svc, db, close } = await setup();
    try {
      // Order 1: 2 cups of large oat-milk iced latte -> (2600 + 300 + 500) * 2 = 6800
      const r1 = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        customerRemark: '少冰',
        subscribeGranted: true,
        items: [
          {
            productId: 'prod_latte',
            quantity: 2,
            optionItemIds: [
              'opt_size_l',
              'opt_temp_ice',
              'opt_sugar_none',
              'opt_bean_house',
              'opt_milk_oat',
            ],
          },
        ],
      });
      expect(r1.order.totalCents).toBe(6800);
      expect(r1.order.pickupCode).toBeNull();

      // Order 2: 1 croissant -> 1800
      const r2 = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'DINE_IN',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      // Duplicate payment callback on order 1 must stay strictly idempotent
      await svc.handlePaymentSuccess({
        orderNo: r1.order.orderNo,
        paidCents: 6800,
        transactionId: 'tx_1',
      });
      await svc.handlePaymentSuccess({
        orderNo: r1.order.orderNo,
        paidCents: 6800,
        transactionId: 'tx_1',
      });

      await svc.handlePaymentSuccess({
        orderNo: r2.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_2',
      });

      const o1 = db.select().from(orders).where(eq(orders.id, r1.order.id)).get()!;
      const o2 = db.select().from(orders).where(eq(orders.id, r2.order.id)).get()!;
      expect(o1.pickupCode).toBe('A001');
      expect(o2.pickupCode).toBe('A002');

      expect(svc.getGlobalWaitingCups(DEFAULT_STORE_ID)).toBe(3);
      expect(svc.getAheadWaitingCups(DEFAULT_STORE_ID, o1)).toBe(0);
      expect(svc.getAheadWaitingCups(DEFAULT_STORE_ID, o2)).toBe(2);

      // Advance o1 to READY_FOR_PICKUP -> o2 ahead waiting cups drops to 0
      await svc.advanceOrderStatus(o1.id, 'MAKING', DEFAULT_STORE_ID);
      await svc.advanceOrderStatus(o1.id, 'READY_FOR_PICKUP', DEFAULT_STORE_ID);
      expect(svc.getAheadWaitingCups(DEFAULT_STORE_ID, o2)).toBe(0);

      // Full refund on o2
      const refunded = await svc.refundFullOrder(o2.id, '顾客临时有事', DEFAULT_STORE_ID);
      expect(refunded.status).toBe('REFUNDED');
      expect(refunded.refundedCents).toBe(1800);
    } finally {
      close();
    }
  });

  it('rejects ordering when store is closed and handles late payment webhook after timeout cancel', async () => {
    const { svc, db, close } = await setup();
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      // Simulate timeout expiration -> CANCELLED
      const expiredCount = svc.expireOverdueOrders(Date.now() + 20 * 60 * 1000);
      expect(expiredCount).toBe(1);

      // Late real payment arrives while store is still open -> recovers into PAID_WAITING with pickup code
      await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_late',
      });
      const recovered = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(recovered.status).toBe('PAID_WAITING');
      expect(recovered.pickupCode).toBe('A001');

      // Close store -> new orders rejected
      db.update(stores).set({ isOpen: 0 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();
      await expect(
        svc.createOrder({
          storeId: DEFAULT_STORE_ID,
          customerId: 'cust_1',
          openid: 'mock_openid_1',
          diningType: 'TAKEAWAY',
          subscribeGranted: false,
          items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
        }),
      ).rejects.toThrow(/已打烊/);
    } finally {
      close();
    }
  });

  it('auto-refunds expired order when late payment arrives after store closed', async () => {
    const { svc, db, close } = await setup();
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      expect(svc.expireOverdueOrders(Date.now() + 20 * 60 * 1000)).toBe(1);
      db.update(stores).set({ isOpen: 0 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();

      const result = await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_late_closed',
      });
      expect(result.processed).toBe(true);
      expect(result.autoRefunded).toBe(true);

      const refunded = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(refunded.status).toBe('REFUNDED');
      expect(refunded.refundedCents).toBe(1800);
      expect(refunded.paidCents).toBe(1800);
      expect(refunded.pickupCode).toBeNull();
    } finally {
      close();
    }
  });

  it('keeps REFUNDING and does not claim processed when closed-store refund gateway fails', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const failing = withRefundBehavior(createPaymentProvider(config), async () => ({
      success: false,
      refundId: '',
      errorMessage: 'gateway down',
    }));
    const { svc, db, close } = await setup(failing);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      expect(svc.expireOverdueOrders(Date.now() + 20 * 60 * 1000)).toBe(1);
      db.update(stores).set({ isOpen: 0 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();

      const result = await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_late_closed_fail',
      });
      expect(result.processed).toBe(false);
      expect(result.autoRefunded).toBe(false);

      const stuck = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(stuck.status).toBe('REFUNDING');
      expect(stuck.status).not.toBe('CANCELLED');
      expect(stuck.paidCents).toBe(1800);
      expect(stuck.pickupCode).toBeNull();
    } finally {
      close();
    }
  });

  it('keeps REFUNDING when closed-store auto-refund throws', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const throwing = withRefundBehavior(createPaymentProvider(config), async () => {
      throw new Error('network timeout');
    });
    const { svc, db, close } = await setup(throwing);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      expect(svc.expireOverdueOrders(Date.now() + 20 * 60 * 1000)).toBe(1);
      db.update(stores).set({ isOpen: 0 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();

      const result = await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_late_closed_throw',
      });
      expect(result.processed).toBe(false);
      expect(result.autoRefunded).toBe(false);

      const stuck = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(stuck.status).toBe('REFUNDING');
      expect(stuck.status).not.toBe('CANCELLED');
      expect(stuck.paidCents).toBe(1800);
    } finally {
      close();
    }
  });

  it('retries REFUNDING after closed-store refund failure even if store reopens', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    let attempts = 0;
    const refundNos: string[] = [];
    const flaky = withRefundBehavior(createPaymentProvider(config), async (params) => {
      attempts += 1;
      refundNos.push(params.refundNo);
      if (attempts === 1) {
        return { success: false, refundId: '', errorMessage: 'gateway down' };
      }
      return { success: true, refundId: `mock_refund_${params.refundNo}` };
    });
    const { svc, db, close } = await setup(flaky);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      expect(svc.expireOverdueOrders(Date.now() + 20 * 60 * 1000)).toBe(1);
      db.update(stores).set({ isOpen: 0 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();

      const first = await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_late_closed_retry',
      });
      expect(first.processed).toBe(false);
      expect(first.autoRefunded).toBe(false);
      expect(db.select().from(orders).where(eq(orders.id, r.order.id)).get()!.status).toBe(
        'REFUNDING',
      );

      db.update(stores).set({ isOpen: 1 }).where(eq(stores.id, DEFAULT_STORE_ID)).run();

      const second = await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_late_closed_retry',
      });
      expect(second.processed).toBe(true);
      expect(second.autoRefunded).toBe(true);

      const done = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(done.status).toBe('REFUNDED');
      expect(done.status).not.toBe('PAID_WAITING');
      expect(done.pickupCode).toBeNull();
      expect(done.refundedCents).toBe(1800);
      expect(refundNos).toEqual([`rf_${r.order.id}`, `rf_${r.order.id}`]);
    } finally {
      close();
    }
  });

  it('auto-refunds a charged CANCELLED order even when the store is open', async () => {
    const { svc, db, close } = await setup();
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });

      expect(svc.expireOverdueOrders(Date.now() + 20 * 60 * 1000)).toBe(1);
      db.update(orders)
        .set({
          paidCents: 1800,
          wxTransactionId: 'tx_already_captured',
          paidAt: Date.now(),
        })
        .where(eq(orders.id, r.order.id))
        .run();

      const result = await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_already_captured',
      });
      expect(result.processed).toBe(true);
      expect(result.autoRefunded).toBe(true);

      const refunded = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(refunded.status).toBe('REFUNDED');
      expect(refunded.status).not.toBe('PAID_WAITING');
      expect(refunded.pickupCode).toBeNull();
    } finally {
      close();
    }
  });

  it('rolls back REFUNDING when refundFullOrder gateway throws', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const throwing = withRefundBehavior(createPaymentProvider(config), async () => {
      throw new Error('network timeout');
    });
    const { svc, db, close } = await setup(throwing);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });
      await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_refund_throw',
      });

      await expect(svc.refundFullOrder(r.order.id, '顾客改单', DEFAULT_STORE_ID)).rejects.toThrow(/退款失败: network timeout/);

      const restored = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(restored.status).toBe('PAID_WAITING');
      expect(restored.status).not.toBe('REFUNDING');
    } finally {
      close();
    }
  });

  it('uses a stable refundNo for staff refundFullOrder', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const refundNos: string[] = [];
    const capturing = withRefundBehavior(createPaymentProvider(config), async (params) => {
      refundNos.push(params.refundNo);
      return { success: true, refundId: `mock_refund_${params.refundNo}` };
    });
    const { svc, close } = await setup(capturing);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });
      await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_staff_rf_no',
      });

      const refunded = await svc.refundFullOrder(r.order.id, '顾客临时有事', DEFAULT_STORE_ID);
      expect(refunded.status).toBe('REFUNDED');
      expect(refundNos).toEqual([`rf_${r.order.id}`]);
    } finally {
      close();
    }
  });

  it('does not auto-complete staff REFUNDING on delayed payment webhook', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    let refundCalls = 0;
    const capturing = withRefundBehavior(createPaymentProvider(config), async (params) => {
      refundCalls += 1;
      return { success: true, refundId: `mock_refund_${params.refundNo}` };
    });
    const { svc, db, close } = await setup(capturing);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });
      await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_staff_lock',
      });
      expect(refundCalls).toBe(0);

      db.update(orders)
        .set({ status: 'REFUNDING', refundReason: '顾客临时有事', updatedAt: Date.now() })
        .where(eq(orders.id, r.order.id))
        .run();

      const result = await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_staff_lock',
      });
      expect(result.processed).toBe(false);
      expect(result.autoRefunded).not.toBe(true);
      expect(refundCalls).toBe(0);

      const stuck = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(stuck.status).toBe('REFUNDING');
      expect(stuck.refundReason).toBe('顾客临时有事');
    } finally {
      close();
    }
  });

  it('staff refund restore does not overwrite REFUNDED when REFUNDING CAS misses', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hanging = withRefundBehavior(createPaymentProvider(config), async () => {
      await held;
      throw new Error('network timeout');
    });
    const { svc, db, close } = await setup(hanging);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });
      await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_cas_restore',
      });

      const refundPromise = svc.refundFullOrder(r.order.id, '顾客改单', DEFAULT_STORE_ID);
      const started = Date.now();
      while (Date.now() - started < 2000) {
        if (db.select().from(orders).where(eq(orders.id, r.order.id)).get()?.status === 'REFUNDING') {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(db.select().from(orders).where(eq(orders.id, r.order.id)).get()!.status).toBe(
        'REFUNDING',
      );

      db.update(orders)
        .set({
          status: 'REFUNDED',
          refundedCents: 1800,
          wxRefundId: 'mock_other_path',
          refundedAt: Date.now(),
          updatedAt: Date.now(),
        })
        .where(eq(orders.id, r.order.id))
        .run();

      release();
      await expect(refundPromise).rejects.toThrow(/订单状态正在变更/);

      const final = db.select().from(orders).where(eq(orders.id, r.order.id)).get()!;
      expect(final.status).toBe('REFUNDED');
      expect(final.status).not.toBe('PAID_WAITING');
    } finally {
      close();
    }
  });

  it('rejects barista advance with 409 while staff refund is in-flight, then completes to REFUNDED', async () => {
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hanging = withRefundBehavior(createPaymentProvider(config), async (params) => {
      await held;
      return { success: true, refundId: `mock_refund_${params.refundNo}` };
    });
    const { svc, db, close } = await setup(hanging);
    try {
      const r = await svc.createOrder({
        storeId: DEFAULT_STORE_ID,
        customerId: 'cust_1',
        openid: 'mock_openid_1',
        diningType: 'TAKEAWAY',
        subscribeGranted: false,
        items: [{ productId: 'prod_croissant', quantity: 1, optionItemIds: [] }],
      });
      await svc.handlePaymentSuccess({
        orderNo: r.order.orderNo,
        paidCents: 1800,
        transactionId: 'tx_cas_advance',
      });

      const refundPromise = svc.refundFullOrder(r.order.id, '顾客临时有事', DEFAULT_STORE_ID);
      const started = Date.now();
      while (Date.now() - started < 2000) {
        if (db.select().from(orders).where(eq(orders.id, r.order.id)).get()?.status === 'REFUNDING') {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(db.select().from(orders).where(eq(orders.id, r.order.id)).get()!.status).toBe(
        'REFUNDING',
      );

      const err = await svc.advanceOrderStatus(r.order.id, 'MAKING', DEFAULT_STORE_ID).then(
        () => {
          throw new Error('expected advanceOrderStatus to reject');
        },
        (caught) => caught,
      );
      expect(err).toBeInstanceOf(BusinessError);
      expect(err.statusCode).toBe(409);
      expect(db.select().from(orders).where(eq(orders.id, r.order.id)).get()!.status).toBe(
        'REFUNDING',
      );

      release();
      const refunded = await refundPromise;
      expect(refunded.status).toBe('REFUNDED');
      expect(db.select().from(orders).where(eq(orders.id, r.order.id)).get()!.status).toBe(
        'REFUNDED',
      );
    } finally {
      close();
    }
  });

  it('rejects cross-store advance/refund/pay even when order id is known', async () => {
    const OTHER_STORE = 'store_foreign';
    const { svc, db, close } = await setup();
    try {
      const now = Date.now();
      db.insert(stores)
        .values({
          id: OTHER_STORE,
          name: '外店',
          bannersJson: '[]',
          isOpen: 1,
          businessHoursJson: '{"start":"00:00","end":"23:59"}',
          pickupPrefix: 'Z',
          updatedAt: now,
        })
        .run();
      db.insert(orders)
        .values({
          id: 'ord_foreign',
          orderNo: 'XC_FOREIGN_1',
          storeId: OTHER_STORE,
          customerId: 'cust_1',
          bizDate: '2026-12-10',
          pickupCode: 'Z001',
          diningType: 'TAKEAWAY',
          status: 'PAID_WAITING',
          totalCents: 1800,
          paidCents: 1800,
          itemCount: 1,
          customerRemark: null,
          paymentProvider: 'MOCK',
          paidAt: now,
          expiresAt: now + 900_000,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(orders)
        .values({
          id: 'ord_foreign_pending',
          orderNo: 'XC_FOREIGN_PENDING',
          storeId: OTHER_STORE,
          customerId: 'cust_1',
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

      const advanceErr = await svc
        .advanceOrderStatus('ord_foreign', 'MAKING', DEFAULT_STORE_ID)
        .then(
          () => {
            throw new Error('expected advance to reject');
          },
          (caught) => caught,
        );
      expect(advanceErr).toBeInstanceOf(BusinessError);
      expect(advanceErr.statusCode).toBe(404);
      expect(db.select().from(orders).where(eq(orders.id, 'ord_foreign')).get()!.status).toBe(
        'PAID_WAITING',
      );

      const refundErr = await svc
        .refundFullOrder('ord_foreign', '跨店退款', DEFAULT_STORE_ID)
        .then(
          () => {
            throw new Error('expected refund to reject');
          },
          (caught) => caught,
        );
      expect(refundErr).toBeInstanceOf(BusinessError);
      expect(refundErr.statusCode).toBe(404);
      expect(db.select().from(orders).where(eq(orders.id, 'ord_foreign')).get()!.status).toBe(
        'PAID_WAITING',
      );

      const payErr = (() => {
        try {
          svc.requireCustomerOrderForPay('ord_foreign_pending', 'cust_1', DEFAULT_STORE_ID);
          throw new Error('expected pay lookup to reject');
        } catch (caught) {
          return caught;
        }
      })();
      expect(payErr).toBeInstanceOf(BusinessError);
      expect((payErr as BusinessError).statusCode).toBe(404);

      const cancelErr = (() => {
        try {
          svc.cancelPendingOrder('ord_foreign_pending', 'cust_1', DEFAULT_STORE_ID);
          throw new Error('expected cancel to reject');
        } catch (caught) {
          return caught;
        }
      })();
      expect(cancelErr).toBeInstanceOf(BusinessError);
      expect((cancelErr as BusinessError).statusCode).toBe(404);
      expect(
        db.select().from(orders).where(eq(orders.id, 'ord_foreign_pending')).get()!.status,
      ).toBe('PENDING_PAYMENT');

      // Same-store path still works
      await svc.advanceOrderStatus('ord_foreign', 'MAKING', OTHER_STORE);
      expect(db.select().from(orders).where(eq(orders.id, 'ord_foreign')).get()!.status).toBe(
        'MAKING',
      );
    } finally {
      close();
    }
  });
});
