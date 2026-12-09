import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminCatalogRoutes } from '../src/routes/admin-catalog.js';

describe('admin catalog routes', () => {
  it('supports manager CRUD and barista sold-out toggles while blocking barista edits', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({ UPLOAD_DIR: '/tmp/xcoffee-test-uploads' });

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminCatalogRoutes({ db, config }));

    const login = async (username: string, password: string) => {
      const res = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      return ((await res.json()) as { token: string }).token;
    };

    try {
      const mgrToken = await login('admin', 'admin123');
      const baristaToken = await login('barista', 'barista123');

      // Barista can toggle product sold-out & ingredient sold-out
      const toggleProd = await app.request('/api/admin/products/prod_latte/sold-out', {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ isSoldOut: true }),
      });
      expect(toggleProd.status).toBe(200);

      const toggleIng = await app.request('/api/admin/option-items/opt_milk_oat/sold-out', {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ isSoldOut: true }),
      });
      expect(toggleIng.status).toBe(200);

      // Barista cannot create a product
      const blockedCreate = await app.request('/api/admin/products', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${baristaToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          categoryId: 'cat_featured',
          name: '越权咖啡',
          basePriceCents: 2000,
        }),
      });
      expect(blockedCreate.status).toBe(403);

      // Manager creates product with mounted option groups + excluded item
      const createRes = await app.request('/api/admin/products', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${mgrToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          categoryId: 'cat_specialty',
          name: '椰青美式',
          subtitle: '清爽电解质',
          basePriceCents: 2700,
          badge: '限定',
          optionGroups: [{ groupId: 'grp_temp', excludedItemIds: ['opt_temp_hot'] }],
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: string };

      const listRes = await app.request('/api/admin/catalog', {
        headers: { authorization: `Bearer ${baristaToken}` },
      });
      expect(listRes.status).toBe(200);
      const listData = (await listRes.json()) as {
        products: Array<{ id: string; isSoldOut: boolean; optionGroups: Array<{ groupId: string; excludedItemIds: string[] }> }>;
      };
      const newProd = listData.products.find((p) => p.id === created.id);
      expect(newProd?.optionGroups[0]?.excludedItemIds).toEqual(['opt_temp_hot']);
      const latte = listData.products.find((p) => p.id === 'prod_latte');
      expect(latte?.isSoldOut).toBe(true);
    } finally {
      close();
    }
  });
});
