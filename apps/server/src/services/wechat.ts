import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.js';

export interface SubscribePickupParams {
  openid: string;
  pickupCode: string;
  productSummary: string;
  storeName: string;
}

export class WechatService {
  private cachedAccessToken: { token: string; expiresAt: number } | null = null;

  constructor(private readonly config: AppConfig) {}

  async code2Session(code: string): Promise<{ openid: string }> {
    if (this.config.MOCK_WX_LOGIN || !this.config.WECHAT_APP_ID || !this.config.WECHAT_APP_SECRET) {
      const normalized = code.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'guest';
      return { openid: `mock_openid_${normalized}` };
    }

    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.searchParams.set('appid', this.config.WECHAT_APP_ID);
    url.searchParams.set('secret', this.config.WECHAT_APP_SECRET);
    url.searchParams.set('js_code', code);
    url.searchParams.set('grant_type', 'authorization_code');

    const resp = await fetch(url);
    const data = (await resp.json()) as { openid?: string; errmsg?: string };
    if (!data.openid) {
      throw new Error(`微信登录失败: ${data.errmsg ?? 'unknown error'}`);
    }
    return { openid: data.openid };
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedAccessToken && this.cachedAccessToken.expiresAt > Date.now() + 60_000) {
      return this.cachedAccessToken.token;
    }
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', this.config.WECHAT_APP_ID);
    url.searchParams.set('secret', this.config.WECHAT_APP_SECRET);

    const resp = await fetch(url);
    const data = (await resp.json()) as { access_token?: string; expires_in?: number; errmsg?: string };
    if (!data.access_token) {
      throw new Error(`获取微信 AccessToken 失败: ${data.errmsg ?? 'unknown'}`);
    }
    this.cachedAccessToken = {
      token: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 7200) * 1000,
    };
    return data.access_token;
  }

  async sendPickupSubscribeMessage(params: SubscribePickupParams): Promise<{ sent: boolean; skipped?: boolean }> {
    if (
      this.config.MOCK_WX_LOGIN ||
      !this.config.WECHAT_APP_ID ||
      !this.config.WECHAT_SUBSCRIBE_TEMPLATE_ID
    ) {
      return { sent: false, skipped: true };
    }

    const token = await this.getAccessToken();
    const resp = await fetch(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${token}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          touser: params.openid,
          template_id: this.config.WECHAT_SUBSCRIBE_TEMPLATE_ID,
          page: 'pages/orders/index',
          data: {
            character_string1: { value: params.pickupCode },
            thing2: { value: params.productSummary.slice(0, 20) },
            thing3: { value: `${params.storeName} 已出品，请取餐`.slice(0, 20) },
          },
        }),
      },
    );
    const data = (await resp.json()) as { errcode?: number; errmsg?: string };
    if (data.errcode && data.errcode !== 0) {
      throw new Error(`发送订阅消息失败: ${data.errmsg ?? data.errcode}`);
    }
    return { sent: true };
  }

  async generateStoreQrCode(storeId: string): Promise<string> {
    fs.mkdirSync(this.config.UPLOAD_DIR, { recursive: true });
    if (this.config.MOCK_WX_LOGIN || !this.config.WECHAT_APP_ID || !this.config.WECHAT_APP_SECRET) {
      const filename = `store-qr-${storeId}.svg`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="360" viewBox="0 0 320 360"><rect width="320" height="360" fill="#FAF7F2"/><rect x="30" y="30" width="260" height="260" rx="16" fill="#FFFFFF" stroke="#3C2A21" stroke-width="4"/><text x="160" y="150" text-anchor="middle" font-size="22" font-family="sans-serif" fill="#3C2A21">XCoffee 小程序码</text><text x="160" y="185" text-anchor="middle" font-size="13" font-family="sans-serif" fill="#C87D55">开发预览占位图 (${storeId})</text><text x="160" y="330" text-anchor="middle" font-size="14" font-family="sans-serif" fill="#3C2A21">微信扫码点单 · 免排队</text></svg>`;
      fs.writeFileSync(path.join(this.config.UPLOAD_DIR, filename), svg, 'utf8');
      return `/uploads/${filename}`;
    }

    const token = await this.getAccessToken();
    const resp = await fetch(
      `https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${token}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          scene: `s=${storeId}`,
          page: 'pages/menu/index',
          width: 430,
        }),
      },
    );
    const contentType = resp.headers.get('content-type') ?? '';
    if (!contentType.includes('image')) {
      const errText = await resp.text();
      throw new Error(`生成小程序码失败: ${errText}`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    const filename = `store-qr-${storeId}.png`;
    fs.writeFileSync(path.join(this.config.UPLOAD_DIR, filename), buf);
    return `/uploads/${filename}`;
  }
}
