import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('exposes PUBLIC_BASE_URL and ADMIN_DIST_DIR defaults for deploy docs', () => {
    const config = loadConfig({
      JWT_SECRET: 'test-jwt-secret-16+',
      PAYMENT_MODE: 'mock',
    });
    expect(config.PUBLIC_BASE_URL).toBe('http://127.0.0.1:3000');
    expect(config.ADMIN_DIST_DIR).toContain('admin/dist');
    expect(config.PORT).toBe(3000);
  });
});
