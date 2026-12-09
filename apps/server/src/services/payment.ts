import { createDecipheriv, createSign, createVerify, randomBytes } from 'node:crypto';
import type { AppConfig } from '../config.js';

export interface CreatePaymentParams {
  orderNo: string;
  totalCents: number;
  description: string;
  openid: string;
}

export interface JsapiPayPayload {
  mode: 'mock' | 'wechat_v3';
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA';
  paySign: string;
}

export interface VerifiedPaymentResult {
  orderNo: string;
  transactionId: string;
  paidCents: number;
  tradeState: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'REFUND';
}

export interface RefundParams {
  orderNo: string;
  refundNo: string;
  totalCents: number;
  refundCents: number;
  reason: string;
}

export interface RefundResult {
  success: boolean;
  refundId: string;
  errorMessage?: string;
}

export interface PaymentProvider {
  readonly mode: 'mock' | 'wechat_v3';
  createJsapiPayment(params: CreatePaymentParams): Promise<JsapiPayPayload>;
  verifyAndParseWebhook(headers: Headers, rawBody: string): Promise<VerifiedPaymentResult>;
  queryOrderPayment(orderNo: string): Promise<VerifiedPaymentResult>;
  refundOrder(params: RefundParams): Promise<RefundResult>;
}

export class MockPaymentProvider implements PaymentProvider {
  readonly mode = 'mock' as const;

  async createJsapiPayment(params: CreatePaymentParams): Promise<JsapiPayPayload> {
    return {
      mode: 'mock',
      timeStamp: String(Math.floor(Date.now() / 1000)),
      nonceStr: randomBytes(12).toString('hex'),
      package: `prepay_id=mock_${params.orderNo}`,
      signType: 'RSA',
      paySign: 'MOCK_SIGN',
    };
  }

  async verifyAndParseWebhook(_headers: Headers, rawBody: string): Promise<VerifiedPaymentResult> {
    const parsed = JSON.parse(rawBody) as {
      orderNo: string;
      paidCents: number;
      transactionId?: string;
    };
    return {
      orderNo: parsed.orderNo,
      paidCents: parsed.paidCents,
      transactionId: parsed.transactionId ?? `mock_tx_${parsed.orderNo}`,
      tradeState: 'SUCCESS',
    };
  }

  async queryOrderPayment(orderNo: string): Promise<VerifiedPaymentResult> {
    return {
      orderNo,
      paidCents: 0,
      transactionId: '',
      tradeState: 'NOTPAY',
    };
  }

  async refundOrder(params: RefundParams): Promise<RefundResult> {
    return {
      success: true,
      refundId: `mock_refund_${params.refundNo}`,
    };
  }
}

export class WechatV3PaymentProvider implements PaymentProvider {
  readonly mode = 'wechat_v3' as const;

  constructor(private readonly config: AppConfig) {}

  private signRsaSha256(message: string): string {
    const signer = createSign('RSA-SHA256');
    signer.update(message);
    signer.end();
    return signer.sign(this.config.WECHAT_PRIVATE_KEY_PEM.replace(/\\n/g, '\n'), 'base64');
  }

  private buildAuthHeader(method: string, urlPath: string, body: string): string {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString('hex');
    const signature = this.signRsaSha256(`${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body}\n`);
    return `WECHATPAY2-SHA256-RSA2048 mchid="${this.config.WECHAT_MCH_ID}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${this.config.WECHAT_MCH_SERIAL_NO}"`;
  }

  async createJsapiPayment(params: CreatePaymentParams): Promise<JsapiPayPayload> {
    const urlPath = '/v3/pay/transactions/jsapi';
    const body = JSON.stringify({
      appid: this.config.WECHAT_APP_ID,
      mchid: this.config.WECHAT_MCH_ID,
      description: params.description,
      out_trade_no: params.orderNo,
      notify_url: this.config.WECHAT_NOTIFY_URL,
      amount: { total: params.totalCents, currency: 'CNY' },
      payer: { openid: params.openid },
    });

    const resp = await fetch(`https://api.mch.weixin.qq.com${urlPath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: this.buildAuthHeader('POST', urlPath, body),
      },
      body,
    });
    const data = (await resp.json()) as { prepay_id?: string; message?: string };
    if (!resp.ok || !data.prepay_id) {
      throw new Error(`微信下单失败: ${data.message ?? resp.status}`);
    }

    const timeStamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = randomBytes(16).toString('hex');
    const pkg = `prepay_id=${data.prepay_id}`;
    const paySign = this.signRsaSha256(`${this.config.WECHAT_APP_ID}\n${timeStamp}\n${nonceStr}\n${pkg}\n`);

    return {
      mode: 'wechat_v3',
      timeStamp,
      nonceStr,
      package: pkg,
      signType: 'RSA',
      paySign,
    };
  }

  async verifyAndParseWebhook(headers: Headers, rawBody: string): Promise<VerifiedPaymentResult> {
    const timestamp = headers.get('wechatpay-timestamp') ?? '';
    const nonce = headers.get('wechatpay-nonce') ?? '';
    const signature = headers.get('wechatpay-signature') ?? '';

    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${timestamp}\n${nonce}\n${rawBody}\n`);
    verifier.end();
    const cert = this.config.WECHAT_PLATFORM_CERT_PEM.replace(/\\n/g, '\n');
    if (!verifier.verify(cert, signature, 'base64')) {
      throw new Error('微信支付回调验签失败');
    }

    const payload = JSON.parse(rawBody) as {
      resource: { ciphertext: string; nonce: string; associated_data: string };
    };
    const cipherBuf = Buffer.from(payload.resource.ciphertext, 'base64');
    const authTag = cipherBuf.subarray(cipherBuf.length - 16);
    const encrypted = cipherBuf.subarray(0, cipherBuf.length - 16);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(this.config.WECHAT_API_V3_KEY, 'utf8'),
      Buffer.from(payload.resource.nonce, 'utf8'),
    );
    decipher.setAuthTag(authTag);
    decipher.setAAD(Buffer.from(payload.resource.associated_data ?? '', 'utf8'));
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const tx = JSON.parse(decrypted) as {
      out_trade_no: string;
      transaction_id: string;
      trade_state: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'REFUND';
      amount: { total: number };
    };

    return {
      orderNo: tx.out_trade_no,
      transactionId: tx.transaction_id,
      paidCents: tx.amount.total,
      tradeState: tx.trade_state,
    };
  }

  async queryOrderPayment(orderNo: string): Promise<VerifiedPaymentResult> {
    const urlPath = `/v3/pay/transactions/out-trade-no/${orderNo}?mchid=${this.config.WECHAT_MCH_ID}`;
    const resp = await fetch(`https://api.mch.weixin.qq.com${urlPath}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: this.buildAuthHeader('GET', urlPath, ''),
      },
    });
    const tx = (await resp.json()) as {
      out_trade_no?: string;
      transaction_id?: string;
      trade_state?: 'SUCCESS' | 'NOTPAY' | 'CLOSED' | 'REFUND';
      amount?: { total: number };
    };
    return {
      orderNo: tx.out_trade_no ?? orderNo,
      transactionId: tx.transaction_id ?? '',
      paidCents: tx.amount?.total ?? 0,
      tradeState: tx.trade_state ?? 'NOTPAY',
    };
  }

  async refundOrder(params: RefundParams): Promise<RefundResult> {
    const urlPath = '/v3/refund/domestic/refunds';
    const body = JSON.stringify({
      out_trade_no: params.orderNo,
      out_refund_no: params.refundNo,
      reason: params.reason,
      amount: {
        refund: params.refundCents,
        total: params.totalCents,
        currency: 'CNY',
      },
    });
    const resp = await fetch(`https://api.mch.weixin.qq.com${urlPath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: this.buildAuthHeader('POST', urlPath, body),
      },
      body,
    });
    const data = (await resp.json()) as { refund_id?: string; message?: string };
    if (!resp.ok || !data.refund_id) {
      return {
        success: false,
        refundId: '',
        errorMessage: data.message ?? `HTTP ${resp.status}`,
      };
    }
    return { success: true, refundId: data.refund_id };
  }
}

export function createPaymentProvider(config: AppConfig): PaymentProvider {
  if (config.PAYMENT_MODE === 'wechat_v3') {
    return new WechatV3PaymentProvider(config);
  }
  return new MockPaymentProvider();
}
