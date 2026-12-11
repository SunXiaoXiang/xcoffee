import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  formatCents,
  type CupLabelPayload,
  type DiningType,
  type OptionItemSnapshot,
  type PrinterType,
  type PrinterVendor,
  type ReceiptPayload,
} from '@xcoffee/shared';
import type { AppDb } from '../db/client.js';
import { orderItems, orders, printJobs, printers, stores } from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import type { SseHub } from '../lib/sse.js';
import { formatLocalTime } from '../lib/time.js';

export interface PrinterAdapter {
  printLabels(config: Record<string, string>, labels: CupLabelPayload[]): Promise<void>;
  printReceipt(config: Record<string, string>, receipt: ReceiptPayload): Promise<void>;
}

const mockPreviewAdapter: PrinterAdapter = {
  async printLabels() {
    // 虚拟杯贴预览器：payload 已落库 print_jobs，供后台热敏纸可视化预览
  },
  async printReceipt() {},
};

const feieAdapter: PrinterAdapter = {
  async printLabels(config, labels) {
    const { user = '', ukey = '', sn = '' } = config;
    if (!user || !ukey || !sn) throw new Error('飞鹅打印机缺少 user/ukey/sn 配置');
    for (const label of labels) {
      const stime = String(Math.floor(Date.now() / 1000));
      const sig = createHash('sha1').update(`${user}${ukey}${stime}`).digest('hex');
      const diningText = label.diningType === 'DINE_IN' ? '堂食' : '打包';
      const content = [
        `<SIZE>40,30</SIZE>`,
        `<TEXT x="10" y="10" font="12" w="2" h="2">#${label.pickupCode} ${diningText} (${label.cupIndex}/${label.totalCups})</TEXT>`,
        `<TEXT x="10" y="60" font="12" w="1" h="2">${label.productName}</TEXT>`,
        `<TEXT x="10" y="110" font="12" w="1" h="1">${label.optionsText || '标准出品'}</TEXT>`,
        label.remark ? `<TEXT x="10" y="150" font="12" w="1" h="1">备注:${label.remark}</TEXT>` : '',
      ].join('');
      const body = new URLSearchParams({
        user,
        stime,
        sig,
        apiname: 'Open_printLabelMsg',
        sn,
        content,
        times: '1',
      });
      const resp = await fetch('http://api.feieyun.cn/Api/Open/', { method: 'POST', body });
      const data = (await resp.json()) as { ret: number; msg?: string };
      if (data.ret !== 0) throw new Error(`飞鹅打印失败: ${data.msg ?? data.ret}`);
    }
  },
  async printReceipt(config, receipt) {
    const { user = '', ukey = '', sn = '' } = config;
    if (!user || !ukey || !sn) throw new Error('飞鹅打印机缺少 user/ukey/sn 配置');
    const stime = String(Math.floor(Date.now() / 1000));
    const sig = createHash('sha1').update(`${user}${ukey}${stime}`).digest('hex');
    const lines = receipt.lines
      .map((l) => `${l.productName} x${l.quantity}  ¥${formatCents(l.lineTotalCents)}<BR>${l.optionsText}<BR>`)
      .join('');
    const content = `<CB>${receipt.storeName}</CB><BR><B>取餐号: ${receipt.pickupCode}</B><BR>${lines}合计: ¥${formatCents(receipt.totalCents)}<BR>时间: ${receipt.paidAtText}<BR>`;
    const body = new URLSearchParams({
      user,
      stime,
      sig,
      apiname: 'Open_printMsg',
      sn,
      content,
      times: '1',
    });
    const resp = await fetch('http://api.feieyun.cn/Api/Open/', { method: 'POST', body });
    const data = (await resp.json()) as { ret: number; msg?: string };
    if (data.ret !== 0) throw new Error(`飞鹅小票失败: ${data.msg ?? data.ret}`);
  },
};

const xpyunAdapter: PrinterAdapter = {
  async printLabels(config, labels) {
    const { user = '', userKey = '', sn = '' } = config;
    if (!user || !userKey || !sn) throw new Error('芯烨打印机缺少 user/userKey/sn 配置');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = createHash('sha1').update(`${user}${userKey}${timestamp}`).digest('hex');
    for (const label of labels) {
      const content = `<PAGE><TEXT x="8" y="8" w="2" h="2">#${label.pickupCode} (${label.cupIndex}/${label.totalCups})</TEXT><TEXT x="8" y="64" w="1" h="2">${label.productName}</TEXT><TEXT x="8" y="116" w="1" h="1">${label.optionsText || '标准出品'}</TEXT></PAGE>`;
      const resp = await fetch('https://open.xpyun.net/api/openapi/xprinter/printLabel', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user, timestamp, sign, sn, content }),
      });
      const data = (await resp.json()) as { code: number; msg?: string };
      if (data.code !== 0) throw new Error(`芯烨杯贴打印失败: ${data.msg ?? data.code}`);
    }
  },
  async printReceipt(config, receipt) {
    const { user = '', userKey = '', sn = '' } = config;
    if (!user || !userKey || !sn) throw new Error('芯烨打印机缺少 user/userKey/sn 配置');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = createHash('sha1').update(`${user}${userKey}${timestamp}`).digest('hex');
    const lines = receipt.lines
      .map((l) => `${l.productName} x${l.quantity} ¥${formatCents(l.lineTotalCents)}\n${l.optionsText}\n`)
      .join('');
    const content = `<CB>${receipt.storeName}</CB>\n<B>取餐号: ${receipt.pickupCode}</B>\n${lines}合计: ¥${formatCents(receipt.totalCents)}\n`;
    const resp = await fetch('https://open.xpyun.net/api/openapi/xprinter/print', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user, timestamp, sign, sn, content }),
    });
    const data = (await resp.json()) as { code: number; msg?: string };
    if (data.code !== 0) throw new Error(`芯烨小票失败: ${data.msg ?? data.code}`);
  },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class PrinterService {
  private readonly retryDelaysMs: number[];
  private readonly adapters: Record<PrinterVendor, PrinterAdapter>;

  constructor(
    private readonly db: AppDb,
    private readonly sse: SseHub,
    opts?: {
      retryDelaysMs?: number[];
      adapterOverrides?: Partial<Record<PrinterVendor, PrinterAdapter>>;
    },
  ) {
    this.retryDelaysMs = opts?.retryDelaysMs ?? [3000, 10000];
    this.adapters = {
      MOCK_PREVIEW: mockPreviewAdapter,
      FEIE: feieAdapter,
      XPYUN: xpyunAdapter,
      ...opts?.adapterOverrides,
    };
  }

  buildCupLabels(
    order: typeof orders.$inferSelect,
    items: Array<typeof orderItems.$inferSelect>,
  ): CupLabelPayload[] {
    const totalCups = items.reduce((s, i) => s + i.quantity, 0);
    const paidAtText = formatLocalTime(order.paidAt ?? order.createdAt);
    const labels: CupLabelPayload[] = [];
    let cupIndex = 0;

    for (const item of items) {
      const options = JSON.parse(item.optionsSnapshotJson || '[]') as OptionItemSnapshot[];
      const optionsText = options.map((o) => o.itemName).join(' / ');
      for (let q = 0; q < item.quantity; q++) {
        cupIndex += 1;
        labels.push({
          orderNo: order.orderNo,
          pickupCode: order.pickupCode ?? '---',
          cupIndex,
          totalCups,
          diningType: order.diningType as DiningType,
          productName: item.productNameSnapshot,
          optionsText,
          remark: order.customerRemark,
          paidAtText,
        });
      }
    }
    return labels;
  }

  buildReceipt(
    storeName: string,
    order: typeof orders.$inferSelect,
    items: Array<typeof orderItems.$inferSelect>,
  ): ReceiptPayload {
    return {
      storeName,
      orderNo: order.orderNo,
      pickupCode: order.pickupCode ?? '---',
      diningType: order.diningType as DiningType,
      totalCents: order.totalCents,
      itemCount: order.itemCount,
      remark: order.customerRemark,
      paidAtText: formatLocalTime(order.paidAt ?? order.createdAt),
      lines: items.map((item) => {
        const options = JSON.parse(item.optionsSnapshotJson || '[]') as OptionItemSnapshot[];
        return {
          productName: item.productNameSnapshot,
          optionsText: options.map((o) => o.itemName).join(' / '),
          quantity: item.quantity,
          lineTotalCents: item.lineTotalCents,
        };
      }),
    };
  }

  async dispatchOrderPrintJobs(
    orderId: string,
    onlyType?: PrinterType,
    storeId?: string,
  ): Promise<void> {
    const order = this.db
      .select()
      .from(orders)
      .where(
        storeId
          ? and(eq(orders.id, orderId), eq(orders.storeId, storeId))
          : eq(orders.id, orderId),
      )
      .get();
    if (!order) return;
    const store = this.db.select().from(stores).where(eq(stores.id, order.storeId)).get();
    const items = this.db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).all();

    const enabledPrinters = this.db
      .select()
      .from(printers)
      .where(and(eq(printers.storeId, order.storeId), eq(printers.isEnabled, 1)))
      .all()
      .filter((p) => (onlyType ? p.printerType === onlyType : p.autoPrint === 1));

    for (const printer of enabledPrinters) {
      const jobType = printer.printerType as PrinterType;
      const payload =
        jobType === 'LABEL_CUP'
          ? this.buildCupLabels(order, items)
          : this.buildReceipt(store?.name ?? 'XCoffee', order, items);

      const now = Date.now();
      const jobId = generateId('pj');
      this.db
        .insert(printJobs)
        .values({
          id: jobId,
          orderId,
          printerId: printer.id,
          jobType,
          status: 'PENDING',
          payloadJson: JSON.stringify(payload),
          retryCount: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const adapter = this.adapters[printer.vendor as PrinterVendor];
      const cfg = JSON.parse(printer.configJson || '{}') as Record<string, string>;

      let lastErr: unknown = null;
      let retryCount = 0;
      const maxAttempts = 1 + this.retryDelaysMs.length;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          if (jobType === 'LABEL_CUP') {
            await adapter.printLabels(cfg, payload as CupLabelPayload[]);
          } else {
            await adapter.printReceipt(cfg, payload as ReceiptPayload);
          }
          this.db
            .update(printJobs)
            .set({ status: 'SUCCESS', retryCount, errorMessage: null, updatedAt: Date.now() })
            .where(eq(printJobs.id, jobId))
            .run();
          this.sse.broadcast(order.storeId, 'PRINT_STATUS_UPDATED', {
            orderId,
            jobId,
            status: 'SUCCESS',
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < maxAttempts) {
            retryCount += 1;
            await sleep(this.retryDelaysMs[attempt - 1]);
          }
        }
      }

      if (lastErr) {
        const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
        this.db
          .update(printJobs)
          .set({ status: 'FAILED', retryCount, errorMessage: msg, updatedAt: Date.now() })
          .where(eq(printJobs.id, jobId))
          .run();
        this.sse.broadcast(order.storeId, 'PRINT_STATUS_UPDATED', {
          orderId,
          jobId,
          status: 'FAILED',
          errorMessage: msg,
        });
      }
    }
  }

  async testPrinter(printerId: string): Promise<{ ok: boolean; error?: string }> {
    const printer = this.db.select().from(printers).where(eq(printers.id, printerId)).get();
    if (!printer) return { ok: false, error: '打印机不存在' };
    const adapter = this.adapters[printer.vendor as PrinterVendor];
    const cfg = JSON.parse(printer.configJson || '{}') as Record<string, string>;
    try {
      if (printer.printerType === 'LABEL_CUP') {
        await adapter.printLabels(cfg, [
          {
            orderNo: 'TEST_PRINT',
            pickupCode: 'A000',
            cupIndex: 1,
            totalCups: 1,
            diningType: 'TAKEAWAY',
            productName: '测试杯贴 · 招牌澳白拿铁',
            optionsText: '大杯 / 少冰 / 燕麦奶',
            remark: '打印机连接正常',
            paidAtText: formatLocalTime(),
          },
        ]);
      } else {
        await adapter.printReceipt(cfg, {
          storeName: 'XCoffee 精品咖啡',
          orderNo: 'TEST_PRINT',
          pickupCode: 'A000',
          diningType: 'DINE_IN',
          totalCents: 2600,
          itemCount: 1,
          remark: '小票机连接正常',
          paidAtText: formatLocalTime(),
          lines: [
            {
              productName: '招牌澳白拿铁',
              optionsText: '中杯 / 热饮',
              quantity: 1,
              lineTotalCents: 2600,
            },
          ],
        });
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
