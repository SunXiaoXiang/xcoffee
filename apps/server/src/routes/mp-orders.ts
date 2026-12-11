import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { OptionItemSnapshot } from '@xcoffee/shared';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { DEFAULT_STORE_ID, orderItems, orders, stores } from '../db/schema.js';
import { isWithinBusinessHours } from '../lib/time.js';
import { requireCustomerAuth } from '../middleware/auth.js';
import { getMenuCatalog } from '../services/catalog.js';
import type { OrderLifecycleService } from '../services/order-lifecycle.js';
import type { PaymentProvider } from '../services/payment.js';

const createOrderSchema = z.object({
  diningType: z.enum(['DINE_IN', 'TAKEAWAY']),
  customerRemark: z.string().max(120).optional(),
  subscribeGranted: z.boolean().default(false),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(99),
        optionItemIds: z.array(z.string()).default([]),
      }),
    )
    .min(1),
});

function formatOrderWithItems(
  order: typeof orders.$inferSelect,
  items: Array<typeof orderItems.$inferSelect>,
  aheadWaitingCups?: number,
) {
  return {
    id: order.id,
    orderNo: order.orderNo,
    pickupCode: order.pickupCode,
    diningType: order.diningType,
    status: order.status,
    totalCents: order.totalCents,
    paidCents: order.paidCents,
    refundedCents: order.refundedCents,
    itemCount: order.itemCount,
    customerRemark: order.customerRemark,
    paymentProvider: order.paymentProvider,
    paidAt: order.paidAt,
    makingAt: order.makingAt,
    readyAt: order.readyAt,
    completedAt: order.completedAt,
    expiresAt: order.expiresAt,
    createdAt: order.createdAt,
    aheadWaitingCups,
    items: items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.productNameSnapshot,
      productImage: i.productImageSnapshot,
      unitBasePriceCents: i.unitBasePriceCents,
      unitOptionsDeltaCents: i.unitOptionsDeltaCents,
      options: JSON.parse(i.optionsSnapshotJson || '[]') as OptionItemSnapshot[],
      quantity: i.quantity,
      lineTotalCents: i.lineTotalCents,
    })),
  };
}

export function createMpRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  lifecycle: OrderLifecycleService;
  payment: PaymentProvider;
}) {
  const app = new Hono();

  // 公开接口：扫码落地页一次性拉取门店、菜单、规格与排队杯数
  app.get('/bootstrap', (c) => {
    const storeId = c.req.query('storeId') || DEFAULT_STORE_ID;
    const store = deps.db.select().from(stores).where(eq(stores.id, storeId)).get();
    if (!store) return c.json({ error: '门店不存在' }, 404);
    const hours = JSON.parse(store.businessHoursJson || '{"start":"08:00","end":"22:00"}') as {
      start: string;
      end: string;
    };
    const isCurrentlyOpen = store.isOpen === 1 && isWithinBusinessHours(hours);
    const catalog = getMenuCatalog(deps.db, storeId, false);
    const waitingCups = deps.lifecycle.getGlobalWaitingCups(storeId);

    return c.json({
      store: {
        id: store.id,
        name: store.name,
        logoUrl: store.logoUrl,
        address: store.address,
        phone: store.phone,
        announcement: store.announcement,
        banners: JSON.parse(store.bannersJson || '[]'),
        isOpen: store.isOpen === 1,
        isCurrentlyOpen,
        businessHours: hours,
      },
      paymentMode: deps.config.PAYMENT_MODE,
      subscribeTemplateId: deps.config.WECHAT_SUBSCRIBE_TEMPLATE_ID || null,
      waitingCups,
      ...catalog,
    });
  });

  // 需登录接口
  app.use('/orders/*', requireCustomerAuth(deps.config.JWT_SECRET));
  app.use('/orders', requireCustomerAuth(deps.config.JWT_SECRET));

  app.post('/orders', async (c) => {
    const parsed = createOrderSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: '下单参数无效', issues: parsed.error.issues }, 400);
    }
    const customer = c.get('customer');
    const result = await deps.lifecycle.createOrder({
      storeId: DEFAULT_STORE_ID,
      customerId: customer.customerId,
      openid: customer.openid,
      diningType: parsed.data.diningType,
      customerRemark: parsed.data.customerRemark,
      subscribeGranted: parsed.data.subscribeGranted,
      items: parsed.data.items,
    });
    const items = deps.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, result.order.id))
      .all();
    return c.json(
      {
        order: formatOrderWithItems(result.order, items, 0),
        payment: result.payment,
      },
      201,
    );
  });

  app.post('/orders/:id/mock-pay', async (c) => {
    if (deps.config.PAYMENT_MODE !== 'mock') {
      return c.json({ error: '生产环境已禁用模拟支付' }, 403);
    }
    const customer = c.get('customer');
    const order = deps.lifecycle.requireCustomerOrderForPay(
      c.req.param('id'),
      customer.customerId,
      DEFAULT_STORE_ID,
    );
    await deps.lifecycle.handlePaymentSuccess({
      orderNo: order.orderNo,
      paidCents: order.totalCents,
      transactionId: `mock_tx_${order.orderNo}`,
    });
    const updated = deps.lifecycle.requireCustomerOrderForPay(
      order.id,
      customer.customerId,
      DEFAULT_STORE_ID,
    );
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all();
    return c.json({
      order: formatOrderWithItems(
        updated,
        items,
        deps.lifecycle.getAheadWaitingCups(updated.storeId, updated),
      ),
    });
  });

  app.post('/orders/:id/sync-payment', async (c) => {
    const customer = c.get('customer');
    const order = deps.lifecycle.requireCustomerOrderForPay(
      c.req.param('id'),
      customer.customerId,
      DEFAULT_STORE_ID,
    );
    if (order.status === 'PENDING_PAYMENT' && deps.payment.mode === 'wechat_v3') {
      const queried = await deps.payment.queryOrderPayment(order.orderNo);
      if (queried.tradeState === 'SUCCESS' && queried.paidCents === order.totalCents) {
        await deps.lifecycle.handlePaymentSuccess({
          orderNo: order.orderNo,
          paidCents: queried.paidCents,
          transactionId: queried.transactionId,
        });
      }
    }
    const latest = deps.lifecycle.requireCustomerOrderForPay(
      order.id,
      customer.customerId,
      DEFAULT_STORE_ID,
    );
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all();
    return c.json({
      order: formatOrderWithItems(
        latest,
        items,
        deps.lifecycle.getAheadWaitingCups(latest.storeId, latest),
      ),
    });
  });

  app.post('/orders/:id/cancel', (c) => {
    const customer = c.get('customer');
    const updated = deps.lifecycle.cancelPendingOrder(
      c.req.param('id'),
      customer.customerId,
      DEFAULT_STORE_ID,
    );
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, updated.id)).all();
    return c.json({ order: formatOrderWithItems(updated, items, 0) });
  });

  app.get('/orders', (c) => {
    const customer = c.get('customer');
    const list = deps.db
      .select()
      .from(orders)
      .where(eq(orders.customerId, customer.customerId))
      .orderBy(desc(orders.createdAt))
      .limit(50)
      .all();

    const formatted = list.map((o) => {
      const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, o.id)).all();
      return formatOrderWithItems(o, items, deps.lifecycle.getAheadWaitingCups(o.storeId, o));
    });
    return c.json({ orders: formatted });
  });

  app.get('/orders/:id', (c) => {
    const customer = c.get('customer');
    const order = deps.db.select().from(orders).where(eq(orders.id, c.req.param('id'))).get();
    if (!order || order.customerId !== customer.customerId) {
      return c.json({ error: '订单不存在' }, 404);
    }
    const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).all();
    return c.json({
      order: formatOrderWithItems(
        order,
        items,
        deps.lifecycle.getAheadWaitingCups(order.storeId, order),
      ),
    });
  });

  return app;
}
