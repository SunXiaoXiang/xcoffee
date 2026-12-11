import type Database from 'better-sqlite3';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  calculateOrderPricing,
  canCancelOrderStatus,
  canRefundOrderStatus,
  canTransitionOrderStatus,
  validateAndPriceCartItem,
  type DiningType,
  type OrderStatus,
} from '@xcoffee/shared';
import type { AppDb } from '../db/client.js';
import {
  customers,
  orderItems,
  orders,
  products,
  stores,
} from '../db/schema.js';
import { generateId, generateOrderNo } from '../lib/crypto.js';
import type { SseHub } from '../lib/sse.js';
import { getBizDate, isWithinBusinessHours } from '../lib/time.js';
import { getProductOptionRules } from './catalog.js';
import type { JsapiPayPayload, PaymentProvider } from './payment.js';
import type { PrinterService } from './printer.js';
import type { WechatService } from './wechat.js';

export class BusinessError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = 'BusinessError';
  }
}

/** Closed-store / charged-cancel auto-refund. Distinguishes from staff-initiated REFUNDING. */
const AUTO_REFUND_REASON = '超时回调门店已打烊自动退款';

export interface CreateOrderInput {
  storeId: string;
  customerId: string;
  openid: string;
  diningType: DiningType;
  customerRemark?: string | null;
  subscribeGranted: boolean;
  items: Array<{
    productId: string;
    quantity: number;
    optionItemIds: string[];
  }>;
}

export class OrderLifecycleService {
  constructor(
    private readonly deps: {
      db: AppDb;
      sqlite: Database.Database;
      payment: PaymentProvider;
      printer: PrinterService;
      wechat: WechatService;
      sse: SseHub;
    },
  ) {}

  private isStoreCurrentlyOpen(store: typeof stores.$inferSelect, nowMs = Date.now()): boolean {
    if (store.isOpen !== 1) return false;
    const hours = JSON.parse(store.businessHoursJson || '{"start":"08:00","end":"22:00"}') as {
      start: string;
      end: string;
    };
    return isWithinBusinessHours(hours, nowMs);
  }

  getGlobalWaitingCups(storeId: string): number {
    const row = this.deps.db
      .select({ total: sql<number>`COALESCE(SUM(${orders.itemCount}), 0)` })
      .from(orders)
      .where(and(eq(orders.storeId, storeId), inArray(orders.status, ['PAID_WAITING', 'MAKING'])))
      .get();
    return Number(row?.total ?? 0);
  }

  getAheadWaitingCups(storeId: string, order: typeof orders.$inferSelect): number {
    if ((order.status !== 'PAID_WAITING' && order.status !== 'MAKING') || !order.paidAt) {
      return 0;
    }
    const row = this.deps.db
      .select({ total: sql<number>`COALESCE(SUM(${orders.itemCount}), 0)` })
      .from(orders)
      .where(
        and(
          eq(orders.storeId, storeId),
          inArray(orders.status, ['PAID_WAITING', 'MAKING']),
          lt(orders.paidAt, order.paidAt),
        ),
      )
      .get();
    return Number(row?.total ?? 0);
  }

  async createOrder(
    input: CreateOrderInput,
  ): Promise<{ order: typeof orders.$inferSelect; payment: JsapiPayPayload }> {
    const now = Date.now();
    const store = this.deps.db.select().from(stores).where(eq(stores.id, input.storeId)).get();
    if (!store) throw new BusinessError('门店不存在', 404);
    if (!this.isStoreCurrentlyOpen(store, now)) {
      throw new BusinessError('门店当前已打烊，暂不接单', 400);
    }
    if (input.items.length === 0) {
      throw new BusinessError('请至少选择一杯饮品或商品', 400);
    }

    const pricedItems = input.items.map((reqItem) => {
      const product = this.deps.db
        .select()
        .from(products)
        .where(eq(products.id, reqItem.productId))
        .get();
      if (!product || product.storeId !== input.storeId || product.isAvailable !== 1) {
        throw new BusinessError('所选商品已下架或不存在', 400);
      }
      if (product.isSoldOut === 1) {
        throw new BusinessError(`商品「${product.name}」已估清`, 400);
      }
      const groups = getProductOptionRules(this.deps.db, product.id);
      return validateAndPriceCartItem({
        productId: product.id,
        productName: product.name,
        productImage: product.imageUrl,
        basePriceCents: product.basePriceCents,
        quantity: reqItem.quantity,
        groups,
        selectedOptionItemIds: reqItem.optionItemIds,
      });
    });

    const summary = calculateOrderPricing(pricedItems);
    const orderId = generateId('ord');
    const orderNo = generateOrderNo(now);
    const bizDate = getBizDate(now);
    const expiresAt = now + 15 * 60 * 1000;

    const tx = this.deps.sqlite.transaction(() => {
      this.deps.db
        .insert(orders)
        .values({
          id: orderId,
          orderNo,
          storeId: input.storeId,
          customerId: input.customerId,
          bizDate,
          pickupCode: null,
          diningType: input.diningType,
          status: 'PENDING_PAYMENT',
          totalCents: summary.totalCents,
          paidCents: 0,
          refundedCents: 0,
          itemCount: summary.itemCount,
          customerRemark: input.customerRemark?.trim() || null,
          subscribeGranted: input.subscribeGranted ? 1 : 0,
          paymentProvider: this.deps.payment.mode === 'wechat_v3' ? 'WECHAT_V3' : 'MOCK',
          expiresAt,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (const item of summary.items) {
        this.deps.db
          .insert(orderItems)
          .values({
            id: generateId('oi'),
            orderId,
            productId: item.productId,
            productNameSnapshot: item.productNameSnapshot,
            productImageSnapshot: item.productImageSnapshot,
            unitBasePriceCents: item.unitBasePriceCents,
            unitOptionsDeltaCents: item.unitOptionsDeltaCents,
            optionsSnapshotJson: JSON.stringify(item.optionsSnapshot),
            quantity: item.quantity,
            lineTotalCents: item.lineTotalCents,
          })
          .run();
      }
    });
    tx();

    const order = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get()!;
    const payPayload = await this.deps.payment.createJsapiPayment({
      orderNo,
      totalCents: order.totalCents,
      description: `${store.name} - ${summary.items[0].productNameSnapshot}等${summary.itemCount}件`,
      openid: input.openid,
    });

    return { order, payment: payPayload };
  }

  async handlePaymentSuccess(params: {
    orderNo: string;
    paidCents: number;
    transactionId: string;
  }): Promise<{ processed: boolean; autoRefunded?: boolean; orderId?: string }> {
    const existing = this.deps.db
      .select()
      .from(orders)
      .where(eq(orders.orderNo, params.orderNo))
      .get();
    if (!existing) throw new BusinessError('订单不存在', 404);
    if (params.paidCents !== existing.totalCents) {
      throw new BusinessError('支付金额与订单总额不匹配', 400);
    }

    const store = this.deps.db.select().from(stores).where(eq(stores.id, existing.storeId)).get()!;
    const now = Date.now();
    const bizDate = getBizDate(now);

    const allocatePickupCode = (): string => {
      const row = this.deps.sqlite
        .prepare(
          `INSERT INTO daily_pickup_counters (store_id, biz_date, current_seq)
           VALUES (?, ?, 1)
           ON CONFLICT(store_id, biz_date) DO UPDATE SET current_seq = current_seq + 1
           RETURNING current_seq`,
        )
        .get(existing.storeId, bizDate) as { current_seq: number };
      const seqStr = String(row.current_seq).padStart(3, '0');
      return `${store.pickupPrefix}${seqStr}`;
    };

    let outcome: 'PROCESSED' | 'IDEMPOTENT_SKIP' | 'NEED_AUTO_REFUND' | 'ALREADY_REFUNDED' =
      'IDEMPOTENT_SKIP';
    let assignedPickupCode: string | null = null;

    const lockChargedOrderForRefund = (fromStatus: 'CANCELLED' | 'REFUNDING') => {
      const locked = this.deps.sqlite
        .prepare(
          `UPDATE orders
           SET status = 'REFUNDING',
               paid_cents = ?,
               wx_transaction_id = ?,
               paid_at = COALESCE(paid_at, ?),
               refund_reason = COALESCE(refund_reason, ?),
               updated_at = ?
           WHERE id = ? AND store_id = ? AND status = ?`,
        )
        .run(
          params.paidCents,
          params.transactionId,
          now,
          AUTO_REFUND_REASON,
          now,
          existing.id,
          existing.storeId,
          fromStatus,
        );
      if (locked.changes === 1) {
        outcome = 'NEED_AUTO_REFUND';
        return;
      }
      const after = this.deps.db
        .select()
        .from(orders)
        .where(and(eq(orders.id, existing.id), eq(orders.storeId, existing.storeId)))
        .get();
      if (after?.status === 'REFUNDED') {
        outcome = 'ALREADY_REFUNDED';
      } else if (after?.status === 'REFUNDING' && after.refundReason === AUTO_REFUND_REASON) {
        outcome = 'NEED_AUTO_REFUND';
      }
    };

    const tx = this.deps.sqlite.transaction(() => {
      // 常规路径：PENDING_PAYMENT -> PAID_WAITING
      const res = this.deps.sqlite
        .prepare(
          `UPDATE orders
           SET status = 'PAID_WAITING', paid_cents = ?, wx_transaction_id = ?, paid_at = ?, biz_date = ?, updated_at = ?
           WHERE id = ? AND store_id = ? AND status = 'PENDING_PAYMENT'`,
        )
        .run(
          params.paidCents,
          params.transactionId,
          now,
          bizDate,
          now,
          existing.id,
          existing.storeId,
        );

      if (res.changes === 1) {
        assignedPickupCode = allocatePickupCode();
        this.deps.sqlite
          .prepare(`UPDATE orders SET pickup_code = ? WHERE id = ? AND store_id = ?`)
          .run(assignedPickupCode, existing.id, existing.storeId);
        outcome = 'PROCESSED';
        return;
      }

      // 临界点检查：若刚被超时关单但微信侧已真实扣款
      const current = this.deps.db
        .select()
        .from(orders)
        .where(and(eq(orders.id, existing.id), eq(orders.storeId, existing.storeId)))
        .get()!;
      if (current.status === 'REFUNDED') {
        outcome = 'ALREADY_REFUNDED';
        return;
      }
      // Staff-initiated REFUNDING must not be hijacked by payment-success auto-refund.
      if (current.status === 'REFUNDING' && current.refundReason === AUTO_REFUND_REASON) {
        outcome = 'NEED_AUTO_REFUND';
        return;
      }
      if (current.status === 'CANCELLED') {
        const alreadyCaptured = current.paidCents > 0 || Boolean(current.wxTransactionId);
        // 已真实扣款的取消单必须走退款，禁止因门店重开而恢复履约
        if (alreadyCaptured || !this.isStoreCurrentlyOpen(store, now)) {
          lockChargedOrderForRefund('CANCELLED');
        } else {
          assignedPickupCode = allocatePickupCode();
          this.deps.sqlite
            .prepare(
              `UPDATE orders
               SET status = 'PAID_WAITING', paid_cents = ?, wx_transaction_id = ?, paid_at = ?, biz_date = ?, pickup_code = ?, updated_at = ?
               WHERE id = ? AND store_id = ? AND status = 'CANCELLED'`,
            )
            .run(
              params.paidCents,
              params.transactionId,
              now,
              bizDate,
              assignedPickupCode,
              now,
              existing.id,
              existing.storeId,
            );
          outcome = 'PROCESSED';
        }
      }
    });
    tx();

    if (outcome === 'IDEMPOTENT_SKIP') {
      return { processed: false, orderId: existing.id };
    }
    if (outcome === 'ALREADY_REFUNDED') {
      return { processed: true, autoRefunded: true, orderId: existing.id };
    }

    if (outcome === 'NEED_AUTO_REFUND') {
      const charged = this.deps.db
        .select()
        .from(orders)
        .where(and(eq(orders.id, existing.id), eq(orders.storeId, existing.storeId)))
        .get()!;
      return this.completeAutoRefund(charged);
    }

    // 异步广播吧台 + 异步投递云打印（不阻塞支付回调返回）
    this.deps.sse.broadcast(existing.storeId, 'NEW_ORDER', {
      orderId: existing.id,
      pickupCode: assignedPickupCode,
    });
    void this.deps.printer.dispatchOrderPrintJobs(existing.id, undefined, existing.storeId);

    return { processed: true, orderId: existing.id };
  }

  private requireOrderInStore(orderId: string, storeId: string) {
    const order = this.deps.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.storeId, storeId)))
      .get();
    if (!order) throw new BusinessError('订单不存在', 404);
    return order;
  }

  private casCompleteRefunded(
    orderId: string,
    storeId: string,
    patch: {
      refundedCents?: number;
      wxRefundId?: string | null;
      refundedAt: number;
    },
  ): boolean {
    const now = Date.now();
    const res = this.deps.db
      .update(orders)
      .set({
        status: 'REFUNDED',
        ...(patch.refundedCents !== undefined ? { refundedCents: patch.refundedCents } : {}),
        ...(patch.wxRefundId !== undefined ? { wxRefundId: patch.wxRefundId } : {}),
        refundedAt: patch.refundedAt,
        updatedAt: now,
      })
      .where(
        and(eq(orders.id, orderId), eq(orders.storeId, storeId), eq(orders.status, 'REFUNDING')),
      )
      .run();
    return res.changes === 1;
  }

  private refundConflictResult(
    orderId: string,
  ): { processed: boolean; autoRefunded: boolean; orderId: string } {
    const after = this.deps.db.select().from(orders).where(eq(orders.id, orderId)).get();
    if (after?.status === 'REFUNDED') {
      return { processed: true, autoRefunded: true, orderId };
    }
    return { processed: false, autoRefunded: false, orderId };
  }

  private async completeAutoRefund(
    order: typeof orders.$inferSelect,
  ): Promise<{ processed: boolean; autoRefunded: boolean; orderId: string }> {
    const latest = this.deps.db
      .select()
      .from(orders)
      .where(and(eq(orders.id, order.id), eq(orders.storeId, order.storeId)))
      .get();
    if (!latest) {
      return { processed: false, autoRefunded: false, orderId: order.id };
    }
    if (latest.status === 'REFUNDED') {
      return { processed: true, autoRefunded: true, orderId: latest.id };
    }
    if (latest.status !== 'REFUNDING' || latest.refundReason !== AUTO_REFUND_REASON) {
      return { processed: false, autoRefunded: false, orderId: latest.id };
    }
    if (latest.wxRefundId && (latest.refundedCents ?? 0) > 0) {
      const now = Date.now();
      if (
        !this.casCompleteRefunded(latest.id, latest.storeId, {
          refundedAt: latest.refundedAt ?? now,
        })
      ) {
        return this.refundConflictResult(latest.id);
      }
      return { processed: true, autoRefunded: true, orderId: latest.id };
    }

    const refundCents = latest.paidCents || latest.totalCents;
    const reason = latest.refundReason || AUTO_REFUND_REASON;
    try {
      const refundRes = await this.deps.payment.refundOrder({
        orderNo: latest.orderNo,
        refundNo: `rf_${latest.id}`,
        totalCents: latest.totalCents,
        refundCents,
        reason,
      });
      if (!refundRes.success) {
        console.error(
          `[order-lifecycle] closed-store auto-refund failed for ${latest.orderNo}: ${refundRes.errorMessage ?? '支付网关异常'}`,
        );
        return { processed: false, autoRefunded: false, orderId: latest.id };
      }
      const now = Date.now();
      if (
        !this.casCompleteRefunded(latest.id, latest.storeId, {
          refundedCents: refundCents,
          wxRefundId: refundRes.refundId,
          refundedAt: now,
        })
      ) {
        return this.refundConflictResult(latest.id);
      }
      return { processed: true, autoRefunded: true, orderId: latest.id };
    } catch (err) {
      console.error(`[order-lifecycle] closed-store auto-refund threw for ${latest.orderNo}:`, err);
      return { processed: false, autoRefunded: false, orderId: latest.id };
    }
  }

  async advanceOrderStatus(orderId: string, targetStatus: OrderStatus, storeId: string) {
    const order = this.requireOrderInStore(orderId, storeId);
    const expectedStatus = order.status as OrderStatus;
    if (!canTransitionOrderStatus(expectedStatus, targetStatus)) {
      throw new BusinessError(`订单当前状态「${order.status}」不允许变更为「${targetStatus}」`, 409);
    }

    const now = Date.now();
    const patch: Record<string, unknown> = { status: targetStatus, updatedAt: now };
    if (targetStatus === 'MAKING') patch.makingAt = now;
    if (targetStatus === 'READY_FOR_PICKUP') patch.readyAt = now;
    if (targetStatus === 'COMPLETED') patch.completedAt = now;

    const cas = this.deps.db
      .update(orders)
      .set(patch)
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.storeId, storeId),
          eq(orders.status, expectedStatus),
        ),
      )
      .run();
    if (cas.changes === 0) {
      throw new BusinessError('订单状态正在变更，请重试', 409);
    }

    const updated = this.requireOrderInStore(orderId, storeId);
    this.deps.sse.broadcast(storeId, 'ORDER_UPDATED', {
      orderId,
      status: targetStatus,
      pickupCode: updated.pickupCode,
    });

    if (targetStatus === 'READY_FOR_PICKUP' && updated.subscribeGranted === 1 && updated.pickupCode) {
      const cust = this.deps.db
        .select()
        .from(customers)
        .where(eq(customers.id, updated.customerId))
        .get();
      const store = this.deps.db.select().from(stores).where(eq(stores.id, storeId)).get();
      const items = this.deps.db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).all();
      const summary = items.map((i) => i.productNameSnapshot).join('、');
      if (cust) {
        void this.deps.wechat
          .sendPickupSubscribeMessage({
            openid: cust.openid,
            pickupCode: updated.pickupCode,
            productSummary: summary,
            storeName: store?.name ?? 'XCoffee',
          })
          .catch(() => {});
      }
    }

    return updated;
  }

  cancelPendingOrder(orderId: string, customerId: string, storeId: string) {
    const order = this.deps.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.storeId, storeId),
          eq(orders.customerId, customerId),
        ),
      )
      .get();
    if (!order) {
      throw new BusinessError('订单不存在', 404);
    }
    if (!canCancelOrderStatus(order.status as OrderStatus)) {
      throw new BusinessError('仅待支付订单可以取消', 409);
    }
    this.deps.db
      .update(orders)
      .set({ status: 'CANCELLED', updatedAt: Date.now() })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.storeId, storeId),
          eq(orders.status, 'PENDING_PAYMENT'),
        ),
      )
      .run();
    return this.requireOrderInStore(orderId, storeId);
  }

  /**
   * Customer-scoped payment settle. Rejects when the order is not owned by the
   * customer or does not belong to the expected store (defense against cross-store pay).
   */
  requireCustomerOrderForPay(orderId: string, customerId: string, storeId: string) {
    const order = this.deps.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.storeId, storeId),
          eq(orders.customerId, customerId),
        ),
      )
      .get();
    if (!order) throw new BusinessError('订单不存在', 404);
    return order;
  }

  async refundFullOrder(orderId: string, reason: string, storeId: string) {
    const order = this.requireOrderInStore(orderId, storeId);
    const originalStatus = order.status as OrderStatus;
    if (!canRefundOrderStatus(originalStatus)) {
      throw new BusinessError('当前订单状态不支持退款', 409);
    }

    const lockRes = this.deps.db
      .update(orders)
      .set({ status: 'REFUNDING', refundReason: reason, updatedAt: Date.now() })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.storeId, storeId),
          eq(orders.status, originalStatus),
        ),
      )
      .run();
    if (lockRes.changes === 0) {
      throw new BusinessError('订单状态正在变更，请重试', 409);
    }

    const restoreOriginalStatus = () => {
      const restored = this.deps.db
        .update(orders)
        .set({ status: originalStatus, updatedAt: Date.now() })
        .where(
          and(
            eq(orders.id, orderId),
            eq(orders.storeId, storeId),
            eq(orders.status, 'REFUNDING'),
          ),
        )
        .run();
      if (restored.changes === 0) {
        throw new BusinessError('订单状态正在变更，请重试', 409);
      }
    };

    let refundRes: Awaited<ReturnType<PaymentProvider['refundOrder']>>;
    try {
      refundRes = await this.deps.payment.refundOrder({
        orderNo: order.orderNo,
        refundNo: `rf_${order.id}`,
        totalCents: order.paidCents || order.totalCents,
        refundCents: order.paidCents || order.totalCents,
        reason,
      });
    } catch (err) {
      restoreOriginalStatus();
      throw new BusinessError(
        `退款失败: ${err instanceof Error ? err.message : '支付网关异常'}`,
        400,
      );
    }

    if (!refundRes.success) {
      restoreOriginalStatus();
      throw new BusinessError(`退款失败: ${refundRes.errorMessage ?? '支付网关异常'}`, 400);
    }

    const now = Date.now();
    const completed = this.deps.db
      .update(orders)
      .set({
        status: 'REFUNDED',
        refundedCents: order.paidCents || order.totalCents,
        wxRefundId: refundRes.refundId,
        refundedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(orders.id, orderId), eq(orders.storeId, storeId), eq(orders.status, 'REFUNDING')),
      )
      .run();
    if (completed.changes === 0) {
      const after = this.deps.db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.storeId, storeId)))
        .get();
      if (after?.status !== 'REFUNDED') {
        throw new BusinessError('订单状态正在变更，请重试', 409);
      }
    }

    const updated = this.requireOrderInStore(orderId, storeId);
    this.deps.sse.broadcast(storeId, 'ORDER_UPDATED', {
      orderId,
      status: 'REFUNDED',
      pickupCode: updated.pickupCode,
    });
    return updated;
  }

  expireOverdueOrders(nowMs = Date.now()): number {
    const res = this.deps.db
      .update(orders)
      .set({ status: 'CANCELLED', updatedAt: nowMs })
      .where(and(eq(orders.status, 'PENDING_PAYMENT'), lt(orders.expiresAt, nowMs)))
      .run();
    return res.changes;
  }
}
