import {
  createCipheriv,
  createSign,
  generateKeyPairSync,
  randomBytes,
} from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { WechatV3PaymentProvider } from '../src/services/payment.js';

function pemKeyPair() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function buildProvider(opts?: { platformPrivatePem?: string; platformPublicPem?: string }) {
  const merchant = pemKeyPair();
  const platform = opts?.platformPrivatePem
    ? {
        privateKey: opts.platformPrivatePem,
        publicKey: opts.platformPublicPem!,
      }
    : pemKeyPair();
  const apiV3Key = '0123456789abcdef0123456789abcdef'; // 32 bytes
  const config = loadConfig({
    PAYMENT_MODE: 'wechat_v3',
    WECHAT_APP_ID: 'wx_test_app',
    WECHAT_MCH_ID: '1900000000',
    WECHAT_MCH_SERIAL_NO: 'SERIAL_TEST',
    WECHAT_API_V3_KEY: apiV3Key,
    WECHAT_PRIVATE_KEY_PEM: merchant.privateKey,
    WECHAT_PLATFORM_CERT_PEM: platform.publicKey,
    WECHAT_NOTIFY_URL: 'https://example.com/api/webhooks/wechat-pay',
  });
  return {
    provider: new WechatV3PaymentProvider(config),
    merchant,
    platform,
    apiV3Key,
    config,
  };
}

describe('WechatV3PaymentProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('signs JSAPI prepay and builds client paySign from mocked WeChat response', async () => {
    const { provider } = buildProvider();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ prepay_id: 'wx_prepay_abc' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const pay = await provider.createJsapiPayment({
      orderNo: 'XC20261210001',
      totalCents: 3200,
      description: 'XCoffee 测试单',
      openid: 'oTEST_OPENID',
    });

    expect(pay.mode).toBe('wechat_v3');
    expect(pay.package).toBe('prepay_id=wx_prepay_abc');
    expect(pay.signType).toBe('RSA');
    expect(pay.paySign.length).toBeGreaterThan(40);
    expect(vi.mocked(fetch)).toHaveBeenCalledOnce();
    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(String(url)).toContain('/v3/pay/transactions/jsapi');
    expect(String((init as RequestInit).headers && (init as any).headers.authorization)).toMatch(
      /WECHATPAY2-SHA256-RSA2048/,
    );
  });

  it('verifies webhook RSA signature and decrypts AES-GCM resource payload', async () => {
    const platform = pemKeyPair();
    const { provider, apiV3Key } = buildProvider({
      platformPrivatePem: platform.privateKey,
      platformPublicPem: platform.publicKey,
    });

    const tx = {
      out_trade_no: 'XC20261210002',
      transaction_id: 'wx_tx_9001',
      trade_state: 'SUCCESS',
      amount: { total: 2800 },
    };
    // Provider decrypts nonce via Buffer.from(nonce, 'utf8') — keep ASCII-safe bytes.
    const resourceNonce = randomBytes(12).toString('hex').slice(0, 12);
    const associatedData = 'transaction';
    const cipher = createCipheriv(
      'aes-256-gcm',
      Buffer.from(apiV3Key, 'utf8'),
      Buffer.from(resourceNonce, 'utf8'),
    );
    cipher.setAAD(Buffer.from(associatedData, 'utf8'));
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(tx), 'utf8'),
      cipher.final(),
    ]);
    const ciphertext = Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64');

    const rawBody = JSON.stringify({
      resource: {
        ciphertext,
        nonce: resourceNonce,
        associated_data: associatedData,
      },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const headerNonce = randomBytes(8).toString('hex');
    const signer = createSign('RSA-SHA256');
    signer.update(`${timestamp}\n${headerNonce}\n${rawBody}\n`);
    signer.end();
    const signature = signer.sign(platform.privateKey, 'base64');

    const headers = new Headers({
      'wechatpay-timestamp': timestamp,
      'wechatpay-nonce': headerNonce,
      'wechatpay-signature': signature,
    });

    const parsed = await provider.verifyAndParseWebhook(headers, rawBody);
    expect(parsed).toEqual({
      orderNo: 'XC20261210002',
      transactionId: 'wx_tx_9001',
      paidCents: 2800,
      tradeState: 'SUCCESS',
    });

    await expect(
      provider.verifyAndParseWebhook(
        new Headers({
          'wechatpay-timestamp': timestamp,
          'wechatpay-nonce': headerNonce,
          'wechatpay-signature': 'AAAA',
        }),
        rawBody,
      ),
    ).rejects.toThrow(/验签失败/);
  });

  it('maps refund and query HTTP responses from WeChat V3 APIs', async () => {
    const { provider } = buildProvider();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ refund_id: 'wx_refund_1' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: '余额不足' }), { status: 400 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            out_trade_no: 'XC_Q',
            transaction_id: 'tx_q',
            trade_state: 'SUCCESS',
            amount: { total: 1500 },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const ok = await provider.refundOrder({
      orderNo: 'XC_Q',
      refundNo: 'rf_1',
      totalCents: 1500,
      refundCents: 1500,
      reason: '测试退款',
    });
    expect(ok).toEqual({ success: true, refundId: 'wx_refund_1' });

    const fail = await provider.refundOrder({
      orderNo: 'XC_Q',
      refundNo: 'rf_2',
      totalCents: 1500,
      refundCents: 1500,
      reason: '失败路径',
    });
    expect(fail.success).toBe(false);
    expect(fail.errorMessage).toMatch(/余额不足/);

    const queried = await provider.queryOrderPayment('XC_Q');
    expect(queried).toEqual({
      orderNo: 'XC_Q',
      transactionId: 'tx_q',
      paidCents: 1500,
      tradeState: 'SUCCESS',
    });
  });
});
