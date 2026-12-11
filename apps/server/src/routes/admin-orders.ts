import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import type { OptionItemSnapshot, OrderStatus, PrinterType } from '@xcoffee/shared';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { orderItems, orders, printJobs } from '../db/schema.js';
import type { SseHub } from '../lib/sse.js';
import { requireManager, requireStaffAuth } from '../middleware/auth.js';
import type { OrderLifecycleService } from '../services/order-lifecycle.js';
import type { PrinterService } from '../services/printer.js';

export function createAdminOrderRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  lifecycle: OrderLifecycleService;
  printer: PrinterService;
  sse: SseHub;
}) {
  const app = new Hono();
  app.use('*', requireStaffAuth(deps.config.JWT_SECRET));

  const hydrateOrders = (rows: Array<typeof orders.$inferSelect>) =>
    rows.map((o) => {
      const items = deps.db.select().from(orderItems).where(eq(orderItems.orderId, o.id)).all();
      const jobs = deps.db
        .select()
        .from(printJobs)
        .where(eq(printJobs.orderId, o.id))
        .orderBy(desc(printJobs.createdAt))
        .all();
      const latestPrintStatus = jobs[0]?.status ?? null;
      return {
        ...o,
        latestPrintStatus,
        items: items.map((i) => ({
          id: i.id,
          productId: i.productId,
          productName: i.productNameSnapshot,
          quantity: i.quantity,
          lineTotalCents: i.lineTotalCents,
          options: JSON.parse(i.optionsSnapshotJson || '[]') as OptionItemSnapshot[],
        })),
      };
    });

  // SSE 实时推单流（BARISTA & MANAGER）
  app.get('/orders/stream', (c) => {
    const storeId = c.get('staff').storeId;
    return streamSSE(c, async (stream) => {
      let alive = true;
      const unsubscribe = deps.sse.subscribe(storeId, (msg) => {
        if (!alive) return;
        void stream.writeSSE({
          event: msg.event,
          data: JSON.stringify(msg.data),
        });
      });

      await stream.writeSSE({ event: 'CONNECTED', data: JSON.stringify({ storeId }) });

      const timer = setInterval(() => {
        if (!alive) return;
        void stream.writeSSE({ event: 'HEARTBEAT', data: String(Date.now()) });
      }, 25_000);

      stream.onAbort(() => {
        alive = false;
        clearInterval(timer);
        unsubscribe();
      });

      while (alive) {
        await stream.sleep(1000);
      }
    });
  });

  // 吧台当前活跃订单看板（BARISTA & MANAGER）
  app.get('/orders/active', (c) => {
    const storeId = c.get('staff').storeId;
    const rows = deps.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.storeId, storeId),
          inArray(orders.status, ['PAID_WAITING', 'MAKING', 'READY_FOR_PICKUP']),
        ),
      )
      .orderBy(asc(orders.paidAt))
      .all();
    return c.json({ orders: hydrateOrders(rows) });
  });

  const orderInStore = (orderId: string, storeId: string) =>
    deps.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.storeId, storeId)))
      .get();

  // 推进订单状态（BARISTA & MANAGER）
  app.patch('/orders/:id/status', async (c) => {
    const parsed = z
      .object({ status: z.enum(['MAKING', 'READY_FOR_PICKUP', 'COMPLETED']) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '无效的目标状态' }, 400);
    const storeId = c.get('staff').storeId;
    if (!orderInStore(c.req.param('id'), storeId)) {
      return c.json({ error: '订单不存在' }, 404);
    }
    const updated = await deps.lifecycle.advanceOrderStatus(
      c.req.param('id'),
      parsed.data.status as OrderStatus,
      storeId,
    );
    return c.json({ order: updated });
  });

  // 手动补打杯贴或小票（BARISTA & MANAGER）
  app.post('/orders/:id/reprint', async (c) => {
    const body = z
      .object({ printerType: z.enum(['LABEL_CUP', 'RECEIPT']).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    const storeId = c.get('staff').storeId;
    if (!orderInStore(c.req.param('id'), storeId)) {
      return c.json({ error: '订单不存在' }, 404);
    }
    await deps.printer.dispatchOrderPrintJobs(
      c.req.param('id'),
      body.success ? (body.data.printerType as PrinterType | undefined) : undefined,
      storeId,
    );
    return c.json({ dispatched: true });
  });

  // 查看打印日志与虚拟杯贴内容（BARISTA & MANAGER）
  app.get('/orders/:id/print-jobs', (c) => {
    const storeId = c.get('staff').storeId;
    if (!orderInStore(c.req.param('id'), storeId)) {
      return c.json({ error: '订单不存在' }, 404);
    }
    const jobs = deps.db
      .select()
      .from(printJobs)
      .where(eq(printJobs.orderId, c.req.param('id')))
      .orderBy(desc(printJobs.createdAt))
      .all();
    return c.json({
      printJobs: jobs.map((j) => ({
        ...j,
        payload: JSON.parse(j.payloadJson || 'null'),
      })),
    });
  });

  // 历史订单查询（仅 MANAGER）
  app.get('/orders', requireManager(), (c) => {
    const storeId = c.get('staff').storeId;
    const status = c.req.query('status');
    const bizDate = c.req.query('bizDate');
    const q = c.req.query('q')?.trim().toLowerCase();

    let rows = deps.db
      .select()
      .from(orders)
      .where(eq(orders.storeId, storeId))
      .orderBy(desc(orders.createdAt))
      .limit(200)
      .all();

    if (status) rows = rows.filter((r) => r.status === status);
    if (bizDate) rows = rows.filter((r) => r.bizDate === bizDate);
    if (q) {
      rows = rows.filter(
        (r) =>
          r.orderNo.toLowerCase().includes(q) ||
          (r.pickupCode?.toLowerCase().includes(q) ?? false),
      );
    }

    return c.json({ orders: hydrateOrders(rows) });
  });

  // 整单退款（仅 MANAGER）
  app.post('/orders/:id/refund', requireManager(), async (c) => {
    const parsed = z
      .object({ reason: z.string().min(1).max(100) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '请填写退款原因' }, 400);
    const storeId = c.get('staff').storeId;
    if (!orderInStore(c.req.param('id'), storeId)) {
      return c.json({ error: '订单不存在' }, 404);
    }
    const refunded = await deps.lifecycle.refundFullOrder(
      c.req.param('id'),
      parsed.data.reason,
      storeId,
    );
    return c.json({ order: refunded });
  });

  return app;
}
