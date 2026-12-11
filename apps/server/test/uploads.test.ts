import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  detectImageKind,
  resolveUploadImageExtension,
} from '../src/lib/uploads.js';
import { createAdminAuthRoutes } from '../src/routes/admin-auth.js';
import { createAdminCatalogRoutes } from '../src/routes/admin-catalog.js';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('upload image magic-byte validation', () => {
  it('detects jpeg/png/webp magic and rejects spoofed mime mismatches', () => {
    expect(detectImageKind(PNG_1X1)).toBe('png');
    expect(detectImageKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(
      detectImageKind(Buffer.from('RIFF\x00\x00\x00\x00WEBP....', 'binary')),
    ).toBe('webp');
    expect(detectImageKind(Buffer.from('%PDF-1.4'))).toBeNull();

    expect(resolveUploadImageExtension('image/png', PNG_1X1).ok).toBe(true);
    expect(resolveUploadImageExtension('image/jpeg', PNG_1X1).ok).toBe(false);
    expect(resolveUploadImageExtension('image/gif', PNG_1X1).ok).toBe(false);
  });

  const uploadDirs: string[] = [];
  afterEach(() => {
    for (const dir of uploadDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts real PNG uploads and rejects MIME-spoofed binaries via admin route', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xcoffee-upload-'));
    uploadDirs.push(uploadDir);
    const config = loadConfig({ UPLOAD_DIR: uploadDir });

    const app = new Hono();
    app.route('/api/admin/auth', createAdminAuthRoutes({ db, config }));
    app.route('/api/admin', createAdminCatalogRoutes({ db, config }));

    try {
      const login = await app.request('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' }),
      });
      const token = ((await login.json()) as { token: string }).token;

      const okForm = new FormData();
      okForm.append('file', new File([PNG_1X1], 'ok.png', { type: 'image/png' }));
      const okRes = await app.request('/api/admin/uploads/image', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: okForm,
      });
      expect(okRes.status).toBe(201);
      const okBody = (await okRes.json()) as { url: string };
      expect(okBody.url).toMatch(/^\/uploads\/img_.+\.png$/);

      const spoofForm = new FormData();
      spoofForm.append(
        'file',
        new File([Buffer.from('%PDF-fake')], 'evil.png', { type: 'image/png' }),
      );
      const spoofRes = await app.request('/api/admin/uploads/image', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: spoofForm,
      });
      expect(spoofRes.status).toBe(400);
      expect(((await spoofRes.json()) as { error: string }).error).toMatch(/不是有效的/);
    } finally {
      close();
    }
  });
});
