import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { requireCustomerAuth, requireManager, requireStaffAuth } from '../src/middleware/auth.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createMpAuthRoutes } from '../src/routes/mp-auth.js';
import { WechatService } from '../src/services/wechat.js';

describe('auth and RBAC middleware', () => {
  it('authenticates manager/barista and enforces manager-only routes', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({});
    const wechat = new WechatService(config);

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/mp/auth', createMpAuthRoutes({ db, config, wechat }));

    app.get('/api/admin/barista-ok', requireStaffAuth(config.JWT_SECRET), (c) =>
      c.json({ role: c.get('staff').role }),
    );
    app.get(
      '/api/admin/manager-only',
      requireStaffAuth(config.JWT_SECRET),
      requireManager(),
      (c) => c.json({ ok: true }),
    );
    app.get('/api/mp/me', requireCustomerAuth(config.JWT_SECRET), (c) =>
      c.json({ customerId: c.get('customer').customerId }),
    );

    try {
      // Barista login
      const baristaRes = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'barista', password: 'barista123' }),
      });
      expect(baristaRes.status).toBe(200);
      const baristaData = (await baristaRes.json()) as { token: string; user: { role: string } };
      expect(baristaData.user.role).toBe('BARISTA');

      // Barista can access barista route, blocked on manager-only route
      const okRes = await app.request('/api/admin/barista-ok', {
        headers: { authorization: `Bearer ${baristaData.token}` },
      });
      expect(okRes.status).toBe(200);

      const forbiddenRes = await app.request('/api/admin/manager-only', {
        headers: { authorization: `Bearer ${baristaData.token}` },
      });
      expect(forbiddenRes.status).toBe(403);

      // Manager login can access manager-only route
      const mgrRes = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      });
      const mgrData = (await mgrRes.json()) as { token: string };
      const allowRes = await app.request('/api/admin/manager-only', {
        headers: { authorization: `Bearer ${mgrData.token}` },
      });
      expect(allowRes.status).toBe(200);

      // Miniapp mock login
      const mpRes = await app.request('/api/mp/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'dev_user_001' }),
      });
      expect(mpRes.status).toBe(200);
      const mpData = (await mpRes.json()) as { token: string; customer: { id: string } };
      const meRes = await app.request('/api/mp/me', {
        headers: { authorization: `Bearer ${mpData.token}` },
      });
      expect(meRes.status).toBe(200);
      expect(((await meRes.json()) as { customerId: string }).customerId).toBe(mpData.customer.id);
    } finally {
      close();
    }
  });
});
