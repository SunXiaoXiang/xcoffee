import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { DEFAULT_STORE_ID, customers, orderItems, orders, printJobs, printers } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { SseHub } from '../src/lib/sse.js';
import { createPaymentProvider } from '../src/services/payment.js';
import { PrinterService, type PrinterAdapter } from '../src/services/printer.js';

describe('payment provider and printer service', () => {
  it('supports mock payment creation and refund', async () => {
    const provider = createPaymentProvider(loadConfig({ PAYMENT_MODE: 'mock' }));
    const pay = await provider.createJsapiPayment({
      orderNo: 'XC20261208001',
      totalCents: 3100,
      description: 'XCoffee 咖啡订单',
      openid: 'mock_openid_1',
    });
    expect(pay.mode).toBe('mock');

    const refund = await provider.refundOrder({
      orderNo: 'XC20261208001',
      refundNo: 'RF_001',
      totalCents: 3100,
      refundCents: 3100,
      reason: '顾客改单',
    });
    expect(refund.success).toBe(true);
    expect(refund.refundId).toMatch(/^mock_refund_/);
  });

  it('splits cup labels per cup and retries failed printer adapter twice before marking FAILED', async () => {
    const { db, close } = createDatabase(':memory:');
    await seedDatabase(db);
    const sse = new SseHub();
    const events: string[] = [];
    sse.subscribe(DEFAULT_STORE_ID, (ev) => events.push(ev.event));

    try {
      const now = Date.now();
      db.insert(customers).values({ id: 'cust_1', openid: 'op_1', createdAt: now }).run();
      db.insert(orders)
        .values({
          id: 'ord_1',
          orderNo: 'XC_TEST_1',
          storeId: DEFAULT_STORE_ID,
          customerId: 'cust_1',
          bizDate: '2026-12-08',
          pickupCode: 'A001',
          diningType: 'TAKEAWAY',
          status: 'PAID_WAITING',
          totalCents: 8400,
          paidCents: 8400,
          itemCount: 3,
          customerRemark: '少冰',
          paymentProvider: 'MOCK',
          paidAt: now,
          expiresAt: now + 900_000,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(orderItems)
        .values([
          {
            id: 'oi_1',
            orderId: 'ord_1',
            productId: 'prod_latte',
            productNameSnapshot: '招牌澳白拿铁',
            unitBasePriceCents: 2600,
            unitOptionsDeltaCents: 500,
            optionsSnapshotJson: JSON.stringify([
              { groupId: 'g1', groupName: '奶基底', itemId: 'i1', itemName: 'OATLY 燕麦奶', deltaCents: 500 },
            ]),
            quantity: 2,
            lineTotalCents: 6200,
          },
          {
            id: 'oi_2',
            orderId: 'ord_1',
            productId: 'prod_americano',
            productNameSnapshot: '经典美式咖啡',
            unitBasePriceCents: 2200,
            unitOptionsDeltaCents: 0,
            optionsSnapshotJson: '[]',
            quantity: 1,
            lineTotalCents: 2200,
          },
        ])
        .run();

      // 1) Mock preview succeeds and splits into 3 cup labels (1/3, 2/3, 3/3)
      const service = new PrinterService(db, sse, { retryDelaysMs: [1, 1] });
      await service.dispatchOrderPrintJobs('ord_1');
      const jobs = db.select().from(printJobs).where(eq(printJobs.orderId, 'ord_1')).all();
      expect(jobs).toHaveLength(1);
      expect(jobs[0].status).toBe('SUCCESS');
      const labels = JSON.parse(jobs[0].payloadJson) as Array<{ cupIndex: number; totalCups: number }>;
      expect(labels).toHaveLength(3);
      expect(labels.map((l) => `${l.cupIndex}/${l.totalCups}`)).toEqual(['1/3', '2/3', '3/3']);

      // 2) Failing adapter retries 2 times (total 3 attempts) and broadcasts failure
      let attempts = 0;
      const flakyAdapter: PrinterAdapter = {
        async printLabels() {
          attempts += 1;
          throw new Error('printer offline');
        },
        async printReceipt() {
          attempts += 1;
          throw new Error('printer offline');
        },
      };
      db.update(printers).set({ vendor: 'FEIE' }).where(eq(printers.id, 'printer_mock_cup')).run();
      const flakyService = new PrinterService(db, sse, {
        retryDelaysMs: [1, 1],
        adapterOverrides: { FEIE: flakyAdapter },
      });
      await flakyService.dispatchOrderPrintJobs('ord_1');
      expect(attempts).toBe(3);
      const updatedJobs = db.select().from(printJobs).where(eq(printJobs.orderId, 'ord_1')).all();
      expect(updatedJobs[1].status).toBe('FAILED');
      expect(updatedJobs[1].retryCount).toBe(2);
      expect(events).toContain('PRINT_STATUS_UPDATED');
    } finally {
      close();
    }
  });
});
