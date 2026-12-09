import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { PricingValidationError } from '@xcoffee/shared';
import type { AppConfig } from './config.js';
import type { AppDb } from './db/client.js';
import { SseHub } from './lib/sse.js';
import { createAdminAuthRoutes } from './routes/admin-auth.js';
import { createAdminCatalogRoutes } from './routes/admin-catalog.js';
import { createAdminOrderRoutes } from './routes/admin-orders.js';
import { createAdminStoreRoutes } from './routes/admin-store.js';
import { createMpAuthRoutes } from './routes/mp-auth.js';
import { createMpRoutes } from './routes/mp-orders.js';
import { createWebhookRoutes } from './routes/webhooks.js';
import { BusinessError, OrderLifecycleService } from './services/order-lifecycle.js';
import { createPaymentProvider } from './services/payment.js';
import { PrinterService } from './services/printer.js';
import { WechatService } from './services/wechat.js';

export function createApp(deps: { db: AppDb; sqlite: Database.Database; config: AppConfig }) {
  const sse = new SseHub();
  const payment = createPaymentProvider(deps.config);
  const printer = new PrinterService(deps.db, sse);
  const wechat = new WechatService(deps.config);
  const lifecycle = new OrderLifecycleService({
    db: deps.db,
    sqlite: deps.sqlite,
    payment,
    printer,
    wechat,
    sse,
  });

  const app = new Hono();

  app.use('/api/*', cors());

  app.onError((err, c) => {
    if (err instanceof BusinessError) {
      return c.json({ error: err.message }, err.statusCode);
    }
    if (err instanceof PricingValidationError) {
      return c.json({ error: err.message }, 400);
    }
    console.error('[xcoffee-server error]', err);
    return c.json({ error: '服务器内部错误，请稍后重试' }, 500);
  });

  app.get('/api/health', (c) =>
    c.json({ status: 'ok', paymentMode: deps.config.PAYMENT_MODE, time: Date.now() }),
  );

  // API 路由挂载
  app.route('/api/mp/auth', createMpAuthRoutes({ db: deps.db, config: deps.config, wechat }));
  app.route('/api/mp', createMpRoutes({ db: deps.db, config: deps.config, lifecycle, payment }));
  app.route('/api/admin/auth', createAdminAuthRoutes({ db: deps.db, config: deps.config }));
  app.route('/api/admin', createAdminCatalogRoutes({ db: deps.db, config: deps.config }));
  app.route(
    '/api/admin',
    createAdminOrderRoutes({ db: deps.db, config: deps.config, lifecycle, printer, sse }),
  );
  app.route(
    '/api/admin',
    createAdminStoreRoutes({ db: deps.db, config: deps.config, wechat, printer }),
  );
  app.route('/api/webhooks', createWebhookRoutes({ payment, lifecycle }));

  // 上传图片静态托管（@hono/node-server/serve-static 要求相对 cwd 的 root 路径）
  const uploadRootRel = path.relative(process.cwd(), path.resolve(deps.config.UPLOAD_DIR)) || '.';
  app.use(
    '/uploads/*',
    serveStatic({
      root: uploadRootRel,
      rewriteRequestPath: (p) => p.replace(/^\/uploads/, ''),
    }),
  );

  // Admin SPA 静态托管（当 Phase 2 构建产物存在时自动生效）
  const adminDist = path.resolve(deps.config.ADMIN_DIST_DIR);
  if (fs.existsSync(adminDist)) {
    const adminRootRel = path.relative(process.cwd(), adminDist) || '.';
    app.use('/*', serveStatic({ root: adminRootRel }));
    app.get('*', (c) => {
      const html = fs.readFileSync(path.join(adminDist, 'index.html'), 'utf8');
      return c.html(html);
    });
  }

  return { app, lifecycle, sse };
}
