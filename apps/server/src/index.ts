import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { seedDatabase } from './db/seed.js';

async function main() {
  const config = loadConfig();
  const { db, sqlite, close } = createDatabase(config.DB_PATH);
  await seedDatabase(db);

  const { app, lifecycle } = createApp({ db, sqlite, config });

  // 每 60 秒自动关闭超时未支付订单
  const expireTimer = setInterval(() => {
    try {
      const closed = lifecycle.expireOverdueOrders();
      if (closed > 0) {
        console.log(`[xcoffee] expired ${closed} overdue unpaid orders`);
      }
    } catch (err) {
      console.error('[xcoffee] expireOverdueOrders failed', err);
    }
  }, 60_000);

  const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
    console.log(`[xcoffee] server running at http://localhost:${info.port} (mode=${config.PAYMENT_MODE})`);
  });

  const shutdown = () => {
    clearInterval(expireTimer);
    server.close(() => {
      close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[xcoffee] fatal startup error', err);
  process.exit(1);
});
