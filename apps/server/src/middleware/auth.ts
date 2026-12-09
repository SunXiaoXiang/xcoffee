import type { MiddlewareHandler } from 'hono';
import {
  verifyAppToken,
  type CustomerJwtPayload,
  type StaffJwtPayload,
} from '../lib/jwt.js';

declare module 'hono' {
  interface ContextVariableMap {
    staff: StaffJwtPayload;
    customer: CustomerJwtPayload;
  }
}

function extractBearerToken(header?: string, queryToken?: string): string | null {
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  if (queryToken) {
    return queryToken.trim();
  }
  return null;
}

export function requireStaffAuth(jwtSecret: string): MiddlewareHandler {
  return async (c, next) => {
    const token = extractBearerToken(c.req.header('authorization'), c.req.query('token'));
    if (!token) {
      return c.json({ error: '未登录或令牌缺失' }, 401);
    }
    try {
      const payload = await verifyAppToken(token, jwtSecret);
      if (payload.aud !== 'staff') {
        return c.json({ error: '无效的员工令牌' }, 401);
      }
      c.set('staff', payload);
      await next();
    } catch {
      return c.json({ error: '登录已过期，请重新登录' }, 401);
    }
  };
}

export function requireManager(): MiddlewareHandler {
  return async (c, next) => {
    const staff = c.get('staff');
    if (!staff || staff.role !== 'MANAGER') {
      return c.json({ error: '需要店长权限' }, 403);
    }
    await next();
  };
}

export function requireCustomerAuth(jwtSecret: string): MiddlewareHandler {
  return async (c, next) => {
    const token = extractBearerToken(c.req.header('authorization'));
    if (!token) {
      return c.json({ error: '未登录' }, 401);
    }
    try {
      const payload = await verifyAppToken(token, jwtSecret);
      if (payload.aud !== 'customer') {
        return c.json({ error: '无效的顾客令牌' }, 401);
      }
      c.set('customer', payload);
      await next();
    } catch {
      return c.json({ error: '会话已过期，请重新进入小程序' }, 401);
    }
  };
}
