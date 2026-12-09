import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { categories, optionGroups, printers, products, staffUsers, stores } from '../src/db/schema.js';
import { hashPassword, verifyPassword } from '../src/lib/crypto.js';
import { getBizDate, isWithinBusinessHours } from '../src/lib/time.js';

describe('database initialization and seed', () => {
  it('initializes all 13 tables in memory and seeds idempotently', async () => {
    const { db, sqlite, close } = createDatabase(':memory:');
    try {
      const tables = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>;
      expect(tables.map((t) => t.name).sort()).toEqual([
        'categories',
        'customers',
        'daily_pickup_counters',
        'option_groups',
        'option_items',
        'order_items',
        'orders',
        'print_jobs',
        'printers',
        'product_option_groups',
        'products',
        'staff_users',
        'stores',
      ]);

      await seedDatabase(db);
      await seedDatabase(db); // 幂等重复执行不重复插入

      expect(db.select().from(stores).all()).toHaveLength(1);
      expect(db.select().from(staffUsers).all()).toHaveLength(2);
      expect(db.select().from(printers).all()).toHaveLength(1);
      expect(db.select().from(categories).all().length).toBeGreaterThanOrEqual(4);
      expect(db.select().from(optionGroups).all()).toHaveLength(6);
      expect(db.select().from(products).all().length).toBeGreaterThanOrEqual(8);
    } finally {
      close();
    }
  });

  it('hashes and verifies password via scrypt', () => {
    const hashed = hashPassword('coffee123!');
    expect(verifyPassword('coffee123!', hashed)).toBe(true);
    expect(verifyPassword('wrong', hashed)).toBe(false);
  });

  it('computes Shanghai biz_date and business hours accurately', () => {
    // 2026-12-08T02:00:00Z === Asia/Shanghai 2026-12-08 10:00:00
    const ts10am = Date.parse('2026-12-08T02:00:00Z');
    expect(getBizDate(ts10am)).toBe('2026-12-08');
    expect(isWithinBusinessHours({ start: '08:00', end: '22:00' }, ts10am)).toBe(true);
    expect(isWithinBusinessHours({ start: '11:00', end: '22:00' }, ts10am)).toBe(false);
  });
});
