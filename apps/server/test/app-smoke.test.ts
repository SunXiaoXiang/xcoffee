import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';

describe('createApp full server smoke test', () => {
  it('exposes health check and serves seeded miniapp bootstrap', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const config = loadConfig({ PAYMENT_MODE: 'mock', MOCK_WX_LOGIN: 'true' });
    const { app } = createApp({ db, sqlite, config });

    try {
      const health = await app.request('/api/health');
      expect(health.status).toBe(200);
      expect(((await health.json()) as { status: string }).status).toBe('ok');

      const boot = await app.request('/api/mp/bootstrap');
      expect(boot.status).toBe(200);
      const data = (await boot.json()) as { store: { name: string }; products: unknown[] };
      expect(data.store.name).toBe('XCoffee 精品咖啡');
      expect(data.products.length).toBeGreaterThanOrEqual(8);
    } finally {
      close();
    }
  });
});
