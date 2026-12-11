import { useCallback, useEffect, useState } from 'react';
import { formatCents, type OrderStatus } from '@xcoffee/shared';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { apiRequest } from '../lib/api';
import type { PosOrder } from '../lib/pos-types';

const STATUS_LABEL: Partial<Record<OrderStatus, string>> = {
  PENDING_PAYMENT: '待支付',
  PAID_WAITING: '待制作',
  MAKING: '制作中',
  READY_FOR_PICKUP: '待取餐',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
};

const REFUNDABLE = new Set<OrderStatus>(['PAID_WAITING', 'MAKING', 'READY_FOR_PICKUP', 'COMPLETED']);

export function OrdersPage() {
  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [bizDate, setBizDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (status) params.set('status', status);
    if (bizDate) params.set('bizDate', bizDate);
    const qs = params.toString();
    const data = await apiRequest<{ orders: PosOrder[] }>(`/api/admin/orders${qs ? `?${qs}` : ''}`);
    setOrders(data.orders);
  }, [q, status, bizDate]);

  useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : '加载失败'));
  }, [load]);

  async function onRefund(order: PosOrder) {
    const reason = window.prompt('请输入退款原因', '店长整单退款');
    if (!reason?.trim()) return;
    setBusyId(order.id);
    setError(null);
    try {
      await apiRequest(`/api/admin/orders/${order.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '退款失败');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4 p-4 md:p-6">
      <header>
        <h1 className="font-display text-3xl text-[var(--color-brand)]">订单与退款</h1>
        <p className="text-sm text-[var(--color-brand)]/65">按日期 / 状态 / 取餐号检索，发起整单退款</p>
      </header>

      <Card className="grid gap-3 md:grid-cols-4 !p-4">
        <Input placeholder="取餐号 / 订单号" value={q} onChange={(e) => setQ(e.target.value)} />
        <Input type="date" value={bizDate} onChange={(e) => setBizDate(e.target.value)} />
        <select
          className="h-11 rounded-md border border-[var(--color-brand)]/15 bg-white px-3 text-sm"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">全部状态</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <Button onClick={() => void load()}>查询</Button>
      </Card>

      {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}

      <div className="space-y-2">
        {orders.map((order) => (
          <Card key={order.id} className="space-y-2 !p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-display text-2xl text-[var(--color-brand)]">{order.pickupCode ?? '—'}</p>
                <p className="text-xs text-[var(--color-brand)]/55">{order.orderNo}</p>
                <p className="mt-1 text-sm text-[var(--color-brand)]/75">
                  {STATUS_LABEL[order.status] ?? order.status} · {formatCents(order.totalCents)} ·{' '}
                  {order.diningType === 'DINE_IN' ? '堂食' : '打包'}
                </p>
              </div>
              {REFUNDABLE.has(order.status) ? (
                <Button
                  variant="secondary"
                  disabled={busyId === order.id}
                  onClick={() => void onRefund(order)}
                >
                  整单退款
                </Button>
              ) : null}
            </div>
            <ul className="text-sm text-[var(--color-brand)]/70">
              {order.items.map((item) => (
                <li key={item.id}>
                  {item.productName} ×{item.quantity}
                  {item.options.length
                    ? `（${item.options.map((o) => o.itemName).join('/')}）`
                    : ''}
                </li>
              ))}
            </ul>
          </Card>
        ))}
        {orders.length === 0 ? <p className="text-sm text-[var(--color-brand)]/50">暂无订单</p> : null}
      </div>
    </div>
  );
}
