import { Hono } from 'hono';
import { BusinessError, type OrderLifecycleService } from '../services/order-lifecycle.js';
import type { PaymentProvider } from '../services/payment.js';

export function createWebhookRoutes(deps: {
  payment: PaymentProvider;
  lifecycle: OrderLifecycleService;
}) {
  const app = new Hono();

  app.post('/wechat-pay', async (c) => {
    const rawBody = await c.req.text();
    try {
      const verified = await deps.payment.verifyAndParseWebhook(c.req.raw.headers, rawBody);
      if (verified.tradeState === 'SUCCESS') {
        const result = await deps.lifecycle.handlePaymentSuccess({
          orderNo: verified.orderNo,
          paidCents: verified.paidCents,
          transactionId: verified.transactionId,
        });
        // Duplicate pay / staff REFUNDING skip: ack 2xx
        // Failed auto-refund: { processed:false, autoRefunded:false } → HTTP 5xx so WeChat retries
        // Missing autoRefunded on { processed:false } is IDEMPOTENT_SKIP — ack 200
        if (result.processed === false && result.autoRefunded === false) {
          return c.json({ code: 'FAIL', message: 'auto refund pending retry' }, 500);
        }
      }
      return c.json({ code: 'SUCCESS', message: '成功' }, 200);
    } catch (err) {
      const status = err instanceof BusinessError ? err.statusCode : 400;
      return c.json(
        { code: 'FAIL', message: err instanceof Error ? err.message : '回调处理失败' },
        status,
      );
    }
  });

  return app;
}
