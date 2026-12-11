import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CupLabelPreview } from '../components/CupLabelPreview';
import { OrderCard } from '../components/OrderCard';
import { SoldOutDrawer } from '../components/SoldOutDrawer';
import { Button } from '../components/ui/button';
import { apiRequest } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  applyPrintStatus,
  groupOrdersByColumn,
  newOrderVoiceText,
  nextStatusFor,
  POS_COLUMNS,
  removeCompletedFromBoard,
} from '../lib/pos-board';
import type { PosOrder, PrintJobRow } from '../lib/pos-types';
import { connectOrderStream } from '../lib/sse';

type StreamState = 'connecting' | 'live' | 'reconnecting';

export function PosPage() {
  const { user, token, logout } = useAuth();
  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [streamState, setStreamState] = useState<StreamState>('connecting');
  const [voiceOn, setVoiceOn] = useState(false);
  const [soldOutOpen, setSoldOutOpen] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [previewOrder, setPreviewOrder] = useState<PosOrder | null>(null);
  const [previewJobs, setPreviewJobs] = useState<PrintJobRow[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const voiceOnRef = useRef(voiceOn);
  voiceOnRef.current = voiceOn;

  const refreshActive = useCallback(async () => {
    try {
      const data = await apiRequest<{ orders: PosOrder[] }>('/api/admin/orders/active');
      setOrders(data.orders);
      setBoardError(null);
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : '刷新活跃订单失败');
    }
  }, []);

  useEffect(() => {
    void refreshActive();
  }, [refreshActive]);

  useEffect(() => {
    if (!token) return;

    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disconnect: () => void = () => {};

    const speakNewOrder = (pickupCode: string | null | undefined) => {
      if (!voiceOnRef.current || typeof window === 'undefined' || !window.speechSynthesis) return;
      const utter = new SpeechSynthesisUtterance(newOrderVoiceText(pickupCode));
      utter.lang = 'zh-CN';
      window.speechSynthesis.speak(utter);
    };

    const connect = () => {
      if (closed) return;
      setStreamState((prev) => (prev === 'live' ? 'live' : 'connecting'));
      disconnect = connectOrderStream(token, {
        onOpen: () => {
          if (closed) return;
          setStreamState('live');
          void refreshActive();
        },
        onEvent: (type, data) => {
          if (closed) return;
          if (type === 'CONNECTED') {
            setStreamState('live');
            void refreshActive();
            return;
          }
          if (type === 'NEW_ORDER') {
            const payload = data as { pickupCode?: string | null };
            speakNewOrder(payload.pickupCode);
            void refreshActive();
            return;
          }
          if (type === 'ORDER_UPDATED') {
            const payload = data as { orderId: string; status: PosOrder['status'] };
            setOrders((prev) => removeCompletedFromBoard(prev, payload.orderId, payload.status));
            void refreshActive();
            return;
          }
          if (type === 'PRINT_STATUS_UPDATED') {
            const payload = data as {
              orderId: string;
              status: PosOrder['latestPrintStatus'];
            };
            setOrders((prev) => applyPrintStatus(prev, payload.orderId, payload.status));
          }
        },
        onError: () => {
          if (closed) return;
          setStreamState('reconnecting');
          disconnect();
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(connect, 1500);
        },
      });
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      disconnect();
    };
  }, [token, refreshActive]);

  const columns = useMemo(() => groupOrdersByColumn(orders), [orders]);

  async function onAdvance(order: PosOrder) {
    const next = nextStatusFor(order.status);
    if (!next) return;
    setBusyOrderId(order.id);
    try {
      await apiRequest(`/api/admin/orders/${order.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      await refreshActive();
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : '推进状态失败');
    } finally {
      setBusyOrderId(null);
    }
  }

  async function onReprint(order: PosOrder) {
    setBusyOrderId(order.id);
    try {
      await apiRequest(`/api/admin/orders/${order.id}/reprint`, {
        method: 'POST',
        body: JSON.stringify({ printerType: 'LABEL_CUP' }),
      });
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : '补打失败');
    } finally {
      setBusyOrderId(null);
    }
  }

  async function onPreview(order: PosOrder) {
    setPreviewOrder(order);
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewJobs([]);
    try {
      const data = await apiRequest<{ printJobs: PrintJobRow[] }>(
        `/api/admin/orders/${order.id}/print-jobs`,
      );
      setPreviewJobs(data.printJobs);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : '加载预览失败');
    } finally {
      setPreviewLoading(false);
    }
  }

  const streamLabel =
    streamState === 'live' ? 'SSE 已连接' : streamState === 'reconnecting' ? 'SSE 重连中…' : 'SSE 连接中…';

  return (
    <div className="mx-auto flex min-h-dvh max-w-[1400px] flex-col gap-4 px-3 py-4 md:px-5">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-brand)]/10 bg-white/80 px-4 py-3 backdrop-blur">
        <div>
          <p className="text-sm text-[var(--color-accent)]">吧台接单台</p>
          <h1 className="font-display text-3xl text-[var(--color-brand)]">XCoffee POS</h1>
          <p className="text-sm text-[var(--color-brand)]/65">
            {user?.displayName} · {user?.role === 'MANAGER' ? '店长' : '咖啡师'} · {streamLabel}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={voiceOn ? 'primary' : 'secondary'}
            onClick={() => {
              setVoiceOn((v) => {
                const next = !v;
                if (next && typeof window !== 'undefined' && window.speechSynthesis) {
                  window.speechSynthesis.speak(new SpeechSynthesisUtterance('语音播报已开启'));
                }
                return next;
              });
            }}
          >
            {voiceOn ? '语音开' : '语音关'}
          </Button>
          <Button variant="secondary" onClick={() => setSoldOutOpen(true)}>
            快捷估清
          </Button>
          <Button variant="ghost" onClick={() => void refreshActive()}>
            刷新
          </Button>
          <Button variant="secondary" onClick={logout}>
            退出
          </Button>
        </div>
      </header>

      {boardError ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-[var(--color-danger)]" role="alert">
          {boardError}
        </p>
      ) : null}

      <div className="grid flex-1 gap-3 lg:grid-cols-3">
        {POS_COLUMNS.map((col) => (
          <section key={col.status} className="flex min-h-[24rem] flex-col rounded-2xl bg-white/55 p-3">
            <header className="mb-3 flex items-center justify-between px-1">
              <h2 className="text-lg font-semibold text-[var(--color-brand)]">{col.title}</h2>
              <span className="rounded-full bg-[var(--color-brand)]/8 px-2.5 py-0.5 text-xs text-[var(--color-brand)]">
                {columns[col.status].length}
              </span>
            </header>
            <div className="flex flex-1 flex-col gap-3">
              {columns[col.status].length === 0 ? (
                <p className="px-1 text-sm text-[var(--color-brand)]/45">暂无订单</p>
              ) : (
                columns[col.status].map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    busy={busyOrderId === order.id}
                    onAdvance={(o) => void onAdvance(o)}
                    onReprint={(o) => void onReprint(o)}
                    onPreview={(o) => void onPreview(o)}
                  />
                ))
              )}
            </div>
          </section>
        ))}
      </div>

      <SoldOutDrawer open={soldOutOpen} onClose={() => setSoldOutOpen(false)} />
      <CupLabelPreview
        open={!!previewOrder}
        orderLabel={previewOrder ? `${previewOrder.pickupCode ?? ''} · ${previewOrder.orderNo}` : ''}
        jobs={previewJobs}
        loading={previewLoading}
        error={previewError}
        onClose={() => setPreviewOrder(null)}
      />
    </div>
  );
}
