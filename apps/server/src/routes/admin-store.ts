import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { orderItems, orders, printers, staffUsers, stores } from '../db/schema.js';
import { generateId, hashPassword } from '../lib/crypto.js';
import { getBizDate, getLocalHour } from '../lib/time.js';
import { requireManager, requireStaffAuth } from '../middleware/auth.js';
import type { PrinterService } from '../services/printer.js';
import type { WechatService } from '../services/wechat.js';

const updateStoreSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  logoUrl: z.string().max(500).nullable().optional(),
  address: z.string().max(200).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  announcement: z.string().max(200).nullable().optional(),
  banners: z
    .array(
      z.object({
        title: z.string().max(80),
        imageUrl: z.string().max(500),
        linkProductId: z.string().optional(),
      }),
    )
    .optional(),
  isOpen: z.boolean().optional(),
  businessHours: z
    .object({
      start: z.string().regex(/^\d{2}:\d{2}$/),
      end: z.string().regex(/^\d{2}:\d{2}$/),
    })
    .optional(),
  pickupPrefix: z.string().min(1).max(3).optional(),
});

const printerSchema = z.object({
  name: z.string().min(1).max(40),
  vendor: z.enum(['FEIE', 'XPYUN', 'MOCK_PREVIEW']),
  printerType: z.enum(['LABEL_CUP', 'RECEIPT']),
  config: z.record(z.string()).default({}),
  autoPrint: z.boolean().default(true),
  isEnabled: z.boolean().default(true),
});

const staffCreateSchema = z.object({
  username: z.string().min(3).max(30),
  password: z.string().min(6).max(64),
  displayName: z.string().min(1).max(30),
  role: z.enum(['MANAGER', 'BARISTA']),
});

export function createAdminStoreRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  wechat: WechatService;
  printer: PrinterService;
}) {
  const app = new Hono();
  app.use('*', requireStaffAuth(deps.config.JWT_SECRET));

  // 读取门店信息（BARISTA 也可看营业状态）
  app.get('/store', (c) => {
    const store = deps.db
      .select()
      .from(stores)
      .where(eq(stores.id, c.get('staff').storeId))
      .get();
    if (!store) return c.json({ error: '门店不存在' }, 404);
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
        businessHours: JSON.parse(store.businessHoursJson || '{"start":"08:00","end":"22:00"}'),
        pickupPrefix: store.pickupPrefix,
        qrCodeUrl: store.qrCodeUrl,
      },
    });
  });

  // 更新门店信息（仅 MANAGER）
  app.patch('/store', requireManager(), async (c) => {
    const parsed = updateStoreSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '门店参数错误' }, 400);
    const storeId = c.get('staff').storeId;
    const existing = deps.db.select().from(stores).where(eq(stores.id, storeId)).get();
    if (!existing) return c.json({ error: '门店不存在' }, 404);

    const d = parsed.data;
    deps.db
      .update(stores)
      .set({
        name: d.name ?? existing.name,
        logoUrl: d.logoUrl !== undefined ? d.logoUrl : existing.logoUrl,
        address: d.address !== undefined ? d.address : existing.address,
        phone: d.phone !== undefined ? d.phone : existing.phone,
        announcement: d.announcement !== undefined ? d.announcement : existing.announcement,
        bannersJson: d.banners !== undefined ? JSON.stringify(d.banners) : existing.bannersJson,
        isOpen: d.isOpen !== undefined ? (d.isOpen ? 1 : 0) : existing.isOpen,
        businessHoursJson:
          d.businessHours !== undefined
            ? JSON.stringify(d.businessHours)
            : existing.businessHoursJson,
        pickupPrefix: d.pickupPrefix ?? existing.pickupPrefix,
        updatedAt: Date.now(),
      })
      .where(eq(stores.id, storeId))
      .run();

    return c.json({ updated: true });
  });

  // 生成门店小程序码（仅 MANAGER）
  app.post('/store/qrcode', requireManager(), async (c) => {
    const storeId = c.get('staff').storeId;
    const qrCodeUrl = await deps.wechat.generateStoreQrCode(storeId);
    deps.db
      .update(stores)
      .set({ qrCodeUrl, updatedAt: Date.now() })
      .where(eq(stores.id, storeId))
      .run();
    return c.json({ qrCodeUrl });
  });

  // 打印机配置 CRUD 与测试（仅 MANAGER）
  app.get('/printers', requireManager(), (c) => {
    const rows = deps.db
      .select()
      .from(printers)
      .where(eq(printers.storeId, c.get('staff').storeId))
      .all();
    return c.json({
      printers: rows.map((p) => ({
        id: p.id,
        name: p.name,
        vendor: p.vendor,
        printerType: p.printerType,
        config: JSON.parse(p.configJson || '{}'),
        autoPrint: p.autoPrint === 1,
        isEnabled: p.isEnabled === 1,
      })),
    });
  });

  app.post('/printers', requireManager(), async (c) => {
    const parsed = printerSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '打印机参数错误' }, 400);
    const id = generateId('prt');
    deps.db
      .insert(printers)
      .values({
        id,
        storeId: c.get('staff').storeId,
        name: parsed.data.name,
        vendor: parsed.data.vendor,
        printerType: parsed.data.printerType,
        configJson: JSON.stringify(parsed.data.config),
        autoPrint: parsed.data.autoPrint ? 1 : 0,
        isEnabled: parsed.data.isEnabled ? 1 : 0,
        updatedAt: Date.now(),
      })
      .run();
    return c.json({ id }, 201);
  });

  app.patch('/printers/:id', requireManager(), async (c) => {
    const parsed = printerSchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '打印机参数错误' }, 400);
    const id = c.req.param('id');
    const storeId = c.get('staff').storeId;
    const existing = deps.db
      .select()
      .from(printers)
      .where(and(eq(printers.id, id), eq(printers.storeId, storeId)))
      .get();
    if (!existing) return c.json({ error: '打印机不存在' }, 404);
    const d = parsed.data;
    deps.db
      .update(printers)
      .set({
        name: d.name ?? existing.name,
        vendor: d.vendor ?? existing.vendor,
        printerType: d.printerType ?? existing.printerType,
        configJson: d.config !== undefined ? JSON.stringify(d.config) : existing.configJson,
        autoPrint: d.autoPrint !== undefined ? (d.autoPrint ? 1 : 0) : existing.autoPrint,
        isEnabled: d.isEnabled !== undefined ? (d.isEnabled ? 1 : 0) : existing.isEnabled,
        updatedAt: Date.now(),
      })
      .where(and(eq(printers.id, id), eq(printers.storeId, storeId)))
      .run();
    return c.json({ id });
  });

  app.delete('/printers/:id', requireManager(), (c) => {
    const id = c.req.param('id');
    const storeId = c.get('staff').storeId;
    const res = deps.db
      .delete(printers)
      .where(and(eq(printers.id, id), eq(printers.storeId, storeId)))
      .run();
    if (res.changes === 0) return c.json({ error: '打印机不存在' }, 404);
    return c.json({ deleted: true });
  });

  app.post('/printers/:id/test', requireManager(), async (c) => {
    const id = c.req.param('id');
    const storeId = c.get('staff').storeId;
    const existing = deps.db
      .select()
      .from(printers)
      .where(and(eq(printers.id, id), eq(printers.storeId, storeId)))
      .get();
    if (!existing) return c.json({ error: '打印机不存在' }, 404);
    const result = await deps.printer.testPrinter(id);
    return c.json(result, result.ok ? 200 : 400);
  });

  // 员工权限管理（仅 MANAGER）
  app.get('/staff', requireManager(), (c) => {
    const rows = deps.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.storeId, c.get('staff').storeId))
      .all();
    return c.json({
      staff: rows.map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        isActive: u.isActive === 1,
        createdAt: u.createdAt,
      })),
    });
  });

  app.post('/staff', requireManager(), async (c) => {
    const parsed = staffCreateSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '员工参数错误' }, 400);
    const exists = deps.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.username, parsed.data.username))
      .get();
    if (exists) return c.json({ error: '用户名已存在' }, 409);

    const id = generateId('staff');
    deps.db
      .insert(staffUsers)
      .values({
        id,
        storeId: c.get('staff').storeId,
        username: parsed.data.username,
        passwordHash: hashPassword(parsed.data.password),
        displayName: parsed.data.displayName,
        role: parsed.data.role,
        isActive: 1,
        createdAt: Date.now(),
      })
      .run();
    return c.json({ id }, 201);
  });

  app.patch('/staff/:id', requireManager(), async (c) => {
    const parsed = z
      .object({
        displayName: z.string().min(1).max(30).optional(),
        role: z.enum(['MANAGER', 'BARISTA']).optional(),
        isActive: z.boolean().optional(),
        password: z.string().min(6).max(64).optional(),
      })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '员工更新参数错误' }, 400);
    const id = c.req.param('id');
    const storeId = c.get('staff').storeId;
    const existing = deps.db
      .select()
      .from(staffUsers)
      .where(and(eq(staffUsers.id, id), eq(staffUsers.storeId, storeId)))
      .get();
    if (!existing) return c.json({ error: '员工不存在' }, 404);
    const d = parsed.data;
    deps.db
      .update(staffUsers)
      .set({
        displayName: d.displayName ?? existing.displayName,
        role: d.role ?? existing.role,
        isActive: d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.isActive,
        passwordHash: d.password ? hashPassword(d.password) : existing.passwordHash,
      })
      .where(and(eq(staffUsers.id, id), eq(staffUsers.storeId, storeId)))
      .run();
    return c.json({ id });
  });

  // 轻量经营数据看板（仅 MANAGER）
  app.get('/analytics/overview', requireManager(), (c) => {
    const range = c.req.query('range') || 'today';
    const days = range === '30d' ? 30 : range === '7d' ? 7 : 1;
    const storeId = c.get('staff').storeId;

    const now = Date.now();
    const allowedDates = new Set<string>();
    const orderedDates: string[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = getBizDate(now - i * 86_400_000);
      allowedDates.add(d);
      orderedDates.push(d);
    }

    const validStatuses = ['PAID_WAITING', 'MAKING', 'READY_FOR_PICKUP', 'COMPLETED'];
    const validOrders = deps.db
      .select()
      .from(orders)
      .where(eq(orders.storeId, storeId))
      .all()
      .filter((o) => validStatuses.includes(o.status) && allowedDates.has(o.bizDate));

    const revenueCents = validOrders.reduce((sum, o) => sum + o.paidCents, 0);
    const orderCount = validOrders.length;
    const totalCups = validOrders.reduce((sum, o) => sum + o.itemCount, 0);
    const avgOrderCents = orderCount > 0 ? Math.round(revenueCents / orderCount) : 0;

    // 每日趋势
    const dailyMap = new Map<string, { revenueCents: number; orderCount: number; cups: number }>();
    for (const d of orderedDates) {
      dailyMap.set(d, { revenueCents: 0, orderCount: 0, cups: 0 });
    }
    const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({ hour, cups: 0, orderCount: 0 }));

    for (const o of validOrders) {
      const entry = dailyMap.get(o.bizDate);
      if (entry) {
        entry.revenueCents += o.paidCents;
        entry.orderCount += 1;
        entry.cups += o.itemCount;
      }
      const hr = getLocalHour(o.paidAt ?? o.createdAt);
      hourlyBuckets[hr].cups += o.itemCount;
      hourlyBuckets[hr].orderCount += 1;
    }

    // 热销单品 Top 10
    const orderIds = validOrders.map((o) => o.id);
    const items =
      orderIds.length > 0
        ? deps.db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)).all()
        : [];
    const prodAgg = new Map<string, { productId: string; productName: string; cups: number; revenueCents: number }>();
    for (const item of items) {
      const cur = prodAgg.get(item.productId) ?? {
        productId: item.productId,
        productName: item.productNameSnapshot,
        cups: 0,
        revenueCents: 0,
      };
      cur.cups += item.quantity;
      cur.revenueCents += item.lineTotalCents;
      prodAgg.set(item.productId, cur);
    }
    const topProducts = Array.from(prodAgg.values())
      .sort((a, b) => b.cups - a.cups)
      .slice(0, 10);

    return c.json({
      range,
      revenueCents,
      orderCount,
      totalCups,
      avgOrderCents,
      dailyTrend: orderedDates.map((date) => ({ date, ...dailyMap.get(date)! })),
      topProducts,
      hourlyCups: hourlyBuckets,
    });
  });

  return app;
}
