import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { StaffRole } from '@xcoffee/shared';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { staffUsers } from '../db/schema.js';
import { verifyPassword } from '../lib/crypto.js';
import { signStaffToken } from '../lib/jwt.js';
import { requireStaffAuth } from '../middleware/auth.js';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export function createAdminAuthRoutes(deps: { db: AppDb; config: AppConfig }) {
  const app = new Hono();

  app.post('/login', async (c) => {
    const parsed = loginSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: '请输入用户名和密码' }, 400);
    }

    const user = deps.db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.username, parsed.data.username))
      .get();

    if (!user || !user.isActive || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return c.json({ error: '用户名或密码错误' }, 401);
    }

    const role = user.role as StaffRole;
    const token = await signStaffToken(
      {
        staffId: user.id,
        storeId: user.storeId,
        role,
        displayName: user.displayName,
      },
      deps.config.JWT_SECRET,
    );

    return c.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role,
        storeId: user.storeId,
      },
    });
  });

  app.get('/me', requireStaffAuth(deps.config.JWT_SECRET), (c) => {
    const staff = c.get('staff');
    return c.json({
      user: {
        id: staff.staffId,
        displayName: staff.displayName,
        role: staff.role,
        storeId: staff.storeId,
      },
    });
  });

  return app;
}
