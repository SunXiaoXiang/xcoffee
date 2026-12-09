import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { customers } from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { signCustomerToken } from '../lib/jwt.js';
import type { WechatService } from '../services/wechat.js';

const mpLoginSchema = z.object({
  code: z.string().min(1),
  nickname: z.string().max(40).optional(),
  avatarUrl: z.string().max(500).optional(),
});

export function createMpAuthRoutes(deps: {
  db: AppDb;
  config: AppConfig;
  wechat: WechatService;
}) {
  const app = new Hono();

  app.post('/login', async (c) => {
    const parsed = mpLoginSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: '缺少微信登录凭证 code' }, 400);
    }

    const { openid } = await deps.wechat.code2Session(parsed.data.code);
    let customer = deps.db.select().from(customers).where(eq(customers.openid, openid)).get();

    if (!customer) {
      const id = generateId('cust');
      deps.db
        .insert(customers)
        .values({
          id,
          openid,
          nickname: parsed.data.nickname ?? '咖啡爱好者',
          avatarUrl: parsed.data.avatarUrl ?? null,
          createdAt: Date.now(),
        })
        .run();
      customer = deps.db.select().from(customers).where(eq(customers.id, id)).get()!;
    }

    const token = await signCustomerToken(
      { customerId: customer.id, openid: customer.openid },
      deps.config.JWT_SECRET,
    );

    return c.json({
      token,
      customer: {
        id: customer.id,
        nickname: customer.nickname,
        avatarUrl: customer.avatarUrl,
      },
    });
  });

  return app;
}
