import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import {
  categories,
  optionGroups,
  optionItems,
  productOptionGroups,
  products,
} from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { requireManager, requireStaffAuth } from '../middleware/auth.js';
import { getMenuCatalog } from '../services/catalog.js';

const categorySchema = z.object({
  name: z.string().min(1).max(30),
  sortOrder: z.number().int().default(0),
  isVisible: z.boolean().default(true),
});

const productSchema = z.object({
  categoryId: z.string().min(1),
  name: z.string().min(1).max(50),
  subtitle: z.string().max(100).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  imageUrl: z.string().max(500).nullable().optional(),
  basePriceCents: z.number().int().min(0),
  badge: z.string().max(20).nullable().optional(),
  isAvailable: z.boolean().default(true),
  isSoldOut: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  optionGroups: z
    .array(
      z.object({
        groupId: z.string().min(1),
        sortOrder: z.number().int().optional(),
        excludedItemIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});

const optionGroupSchema = z.object({
  name: z.string().min(1).max(30),
  selectionType: z.enum(['SINGLE', 'MULTIPLE']),
  isRequired: z.boolean().default(true),
  maxSelect: z.number().int().min(1).default(1),
  sortOrder: z.number().int().default(0),
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1).max(30),
        priceDeltaCents: z.number().int().min(0).default(0),
        isDefault: z.boolean().default(false),
        isSoldOut: z.boolean().default(false),
        sortOrder: z.number().int().default(0),
      }),
    )
    .optional(),
});

const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export function createAdminCatalogRoutes(deps: { db: AppDb; config: AppConfig }) {
  const app = new Hono();
  app.use('*', requireStaffAuth(deps.config.JWT_SECRET));

  // BARISTA & MANAGER: 查看目录 + 快捷估清
  app.get('/catalog', (c) => {
    const staff = c.get('staff');
    return c.json(getMenuCatalog(deps.db, staff.storeId, true));
  });

  app.patch('/products/:id/sold-out', async (c) => {
    const body = z.object({ isSoldOut: z.boolean() }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: '参数错误' }, 400);
    const id = c.req.param('id');
    const res = deps.db
      .update(products)
      .set({ isSoldOut: body.data.isSoldOut ? 1 : 0, updatedAt: Date.now() })
      .where(eq(products.id, id))
      .run();
    if (res.changes === 0) return c.json({ error: '商品不存在' }, 404);
    return c.json({ id, isSoldOut: body.data.isSoldOut });
  });

  app.patch('/option-items/:id/sold-out', async (c) => {
    const body = z.object({ isSoldOut: z.boolean() }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: '参数错误' }, 400);
    const id = c.req.param('id');
    const res = deps.db
      .update(optionItems)
      .set({ isSoldOut: body.data.isSoldOut ? 1 : 0 })
      .where(eq(optionItems.id, id))
      .run();
    if (res.changes === 0) return c.json({ error: '规格项不存在' }, 404);
    return c.json({ id, isSoldOut: body.data.isSoldOut });
  });

  // MANAGER ONLY: 分类管理
  app.post('/categories', requireManager(), async (c) => {
    const parsed = categorySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '分类参数错误' }, 400);
    const id = generateId('cat');
    deps.db
      .insert(categories)
      .values({
        id,
        storeId: c.get('staff').storeId,
        name: parsed.data.name,
        sortOrder: parsed.data.sortOrder,
        isVisible: parsed.data.isVisible ? 1 : 0,
      })
      .run();
    return c.json({ id }, 201);
  });

  app.patch('/categories/:id', requireManager(), async (c) => {
    const parsed = categorySchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '分类参数错误' }, 400);
    const id = c.req.param('id');
    const patch: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.sortOrder !== undefined) patch.sortOrder = parsed.data.sortOrder;
    if (parsed.data.isVisible !== undefined) patch.isVisible = parsed.data.isVisible ? 1 : 0;
    const res = deps.db.update(categories).set(patch).where(eq(categories.id, id)).run();
    if (res.changes === 0) return c.json({ error: '分类不存在' }, 404);
    return c.json({ id });
  });

  app.delete('/categories/:id', requireManager(), (c) => {
    const id = c.req.param('id');
    const used = deps.db.select().from(products).where(eq(products.categoryId, id)).get();
    if (used) return c.json({ error: '该分类下仍有商品，请先移走商品' }, 409);
    deps.db.delete(categories).where(eq(categories.id, id)).run();
    return c.json({ deleted: true });
  });

  // MANAGER ONLY: 商品 CRUD
  app.post('/products', requireManager(), async (c) => {
    const parsed = productSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '商品参数错误', issues: parsed.error.issues }, 400);
    const now = Date.now();
    const id = generateId('prod');
    const data = parsed.data;

    deps.db
      .insert(products)
      .values({
        id,
        storeId: c.get('staff').storeId,
        categoryId: data.categoryId,
        name: data.name,
        subtitle: data.subtitle ?? null,
        description: data.description ?? null,
        imageUrl: data.imageUrl ?? null,
        basePriceCents: data.basePriceCents,
        badge: data.badge ?? null,
        isAvailable: data.isAvailable ? 1 : 0,
        isSoldOut: data.isSoldOut ? 1 : 0,
        sortOrder: data.sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    data.optionGroups.forEach((g, idx) => {
      deps.db
        .insert(productOptionGroups)
        .values({
          id: generateId('pog'),
          productId: id,
          groupId: g.groupId,
          sortOrder: g.sortOrder ?? idx + 1,
          excludedItemIdsJson: JSON.stringify(g.excludedItemIds),
        })
        .run();
    });

    return c.json({ id }, 201);
  });

  app.patch('/products/:id', requireManager(), async (c) => {
    const parsed = productSchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '商品参数错误' }, 400);
    const id = c.req.param('id');
    const existing = deps.db.select().from(products).where(eq(products.id, id)).get();
    if (!existing) return c.json({ error: '商品不存在' }, 404);

    const data = parsed.data;
    deps.db
      .update(products)
      .set({
        categoryId: data.categoryId ?? existing.categoryId,
        name: data.name ?? existing.name,
        subtitle: data.subtitle !== undefined ? data.subtitle : existing.subtitle,
        description: data.description !== undefined ? data.description : existing.description,
        imageUrl: data.imageUrl !== undefined ? data.imageUrl : existing.imageUrl,
        basePriceCents: data.basePriceCents ?? existing.basePriceCents,
        badge: data.badge !== undefined ? data.badge : existing.badge,
        isAvailable: data.isAvailable !== undefined ? (data.isAvailable ? 1 : 0) : existing.isAvailable,
        isSoldOut: data.isSoldOut !== undefined ? (data.isSoldOut ? 1 : 0) : existing.isSoldOut,
        sortOrder: data.sortOrder ?? existing.sortOrder,
        updatedAt: Date.now(),
      })
      .where(eq(products.id, id))
      .run();

    if (data.optionGroups) {
      deps.db.delete(productOptionGroups).where(eq(productOptionGroups.productId, id)).run();
      data.optionGroups.forEach((g, idx) => {
        deps.db
          .insert(productOptionGroups)
          .values({
            id: generateId('pog'),
            productId: id,
            groupId: g.groupId,
            sortOrder: g.sortOrder ?? idx + 1,
            excludedItemIdsJson: JSON.stringify(g.excludedItemIds),
          })
          .run();
      });
    }
    return c.json({ id });
  });

  app.delete('/products/:id', requireManager(), (c) => {
    deps.db.delete(products).where(eq(products.id, c.req.param('id'))).run();
    return c.json({ deleted: true });
  });

  // MANAGER ONLY: 规格组模板 CRUD
  app.post('/option-groups', requireManager(), async (c) => {
    const parsed = optionGroupSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '规格组参数错误' }, 400);
    const id = generateId('grp');
    const data = parsed.data;

    deps.db
      .insert(optionGroups)
      .values({
        id,
        storeId: c.get('staff').storeId,
        name: data.name,
        selectionType: data.selectionType,
        isRequired: data.isRequired ? 1 : 0,
        maxSelect: data.selectionType === 'SINGLE' ? 1 : data.maxSelect,
        sortOrder: data.sortOrder,
      })
      .run();

    for (const [idx, item] of (data.items ?? []).entries()) {
      deps.db
        .insert(optionItems)
        .values({
          id: generateId('opt'),
          groupId: id,
          name: item.name,
          priceDeltaCents: item.priceDeltaCents,
          isDefault: item.isDefault ? 1 : 0,
          isSoldOut: item.isSoldOut ? 1 : 0,
          sortOrder: item.sortOrder ?? idx + 1,
        })
        .run();
    }
    return c.json({ id }, 201);
  });

  app.patch('/option-groups/:id', requireManager(), async (c) => {
    const parsed = optionGroupSchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: '规格组参数错误' }, 400);
    const id = c.req.param('id');
    const existing = deps.db.select().from(optionGroups).where(eq(optionGroups.id, id)).get();
    if (!existing) return c.json({ error: '规格组不存在' }, 404);

    const data = parsed.data;
    const selType = data.selectionType ?? (existing.selectionType as 'SINGLE' | 'MULTIPLE');
    deps.db
      .update(optionGroups)
      .set({
        name: data.name ?? existing.name,
        selectionType: selType,
        isRequired: data.isRequired !== undefined ? (data.isRequired ? 1 : 0) : existing.isRequired,
        maxSelect: selType === 'SINGLE' ? 1 : (data.maxSelect ?? existing.maxSelect),
        sortOrder: data.sortOrder ?? existing.sortOrder,
      })
      .where(eq(optionGroups.id, id))
      .run();

    if (data.items) {
      deps.db.delete(optionItems).where(eq(optionItems.groupId, id)).run();
      for (const [idx, item] of data.items.entries()) {
        deps.db
          .insert(optionItems)
          .values({
            id: item.id ?? generateId('opt'),
            groupId: id,
            name: item.name,
            priceDeltaCents: item.priceDeltaCents,
            isDefault: item.isDefault ? 1 : 0,
            isSoldOut: item.isSoldOut ? 1 : 0,
            sortOrder: item.sortOrder ?? idx + 1,
          })
          .run();
      }
    }
    return c.json({ id });
  });

  app.delete('/option-groups/:id', requireManager(), (c) => {
    deps.db.delete(optionGroups).where(eq(optionGroups.id, c.req.param('id'))).run();
    return c.json({ deleted: true });
  });

  // MANAGER ONLY: 图片安全上传（<= 2MB, jpg/png/webp）
  app.post('/uploads/image', requireManager(), async (c) => {
    const form = await c.req.parseBody();
    const file = form['file'];
    if (!(file instanceof File)) {
      return c.json({ error: '请上传图片文件字段 file' }, 400);
    }
    const ext = ALLOWED_IMAGE_MIME[file.type];
    if (!ext) {
      return c.json({ error: '仅支持 JPG/PNG/WebP 图片格式' }, 400);
    }
    if (file.size > 2 * 1024 * 1024) {
      return c.json({ error: '图片体积不能超过 2MB' }, 400);
    }
    fs.mkdirSync(deps.config.UPLOAD_DIR, { recursive: true });
    const filename = `${generateId('img')}${ext}`;
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(path.join(deps.config.UPLOAD_DIR, filename), buf);
    return c.json({ url: `/uploads/${filename}` }, 201);
  });

  return app;
}
