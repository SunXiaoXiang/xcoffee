import { formatCents } from '@xcoffee/shared';
import { advanceLabelFor, nextStatusFor } from '../lib/pos-board';
import type { PosOrder } from '../lib/pos-types';
import { Button } from './ui/button';

type Props = {
  order: PosOrder;
  busy?: boolean;
  onAdvance: (order: PosOrder) => void;
  onReprint: (order: PosOrder) => void;
  onPreview: (order: PosOrder) => void;
};

export function OrderCard({ order, busy, onAdvance, onReprint, onPreview }: Props) {
  const next = nextStatusFor(order.status);
  const label = advanceLabelFor(order.status);
  const printFailed = order.latestPrintStatus === 'FAILED';

  return (
    <article
      className={`rounded-xl border bg-white p-4 shadow-sm ${
        printFailed ? 'border-[var(--color-danger)]' : 'border-[var(--color-brand)]/10'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-3xl tracking-wide text-[var(--color-brand)]">
            {order.pickupCode ?? '—'}
          </p>
          <p className="mt-1 text-xs text-[var(--color-brand)]/55">{order.orderNo}</p>
        </div>
        <div className="text-right text-xs text-[var(--color-brand)]/70">
          <p>{order.diningType === 'DINE_IN' ? '堂食' : '打包'}</p>
          <p className="mt-1 font-medium text-[var(--color-brand)]">{formatCents(order.totalCents)}</p>
        </div>
      </div>

      <ul className="mt-3 space-y-2 border-t border-[var(--color-brand)]/8 pt-3">
        {order.items.map((item) => (
          <li key={item.id} className="text-sm text-[var(--color-brand)]">
            <div className="flex justify-between gap-2">
              <span className="font-medium">
                {item.productName} ×{item.quantity}
              </span>
              <span className="text-[var(--color-brand)]/60">{formatCents(item.lineTotalCents)}</span>
            </div>
            {item.options.length > 0 ? (
              <p className="mt-0.5 text-xs text-[var(--color-brand)]/55">
                {item.options.map((o) => o.itemName).join(' / ')}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      {order.customerRemark ? (
        <p className="mt-3 rounded-md bg-[var(--color-cream)] px-2 py-1.5 text-xs text-[var(--color-brand)]/80">
          备注：{order.customerRemark}
        </p>
      ) : null}

      {printFailed ? (
        <p className="mt-3 text-xs font-medium text-[var(--color-danger)]">杯贴/小票打印失败，可补打</p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {next && label ? (
          <Button className="min-h-12 min-w-[7.5rem] flex-1 text-base" disabled={busy} onClick={() => onAdvance(order)}>
            {label}
          </Button>
        ) : null}
        <Button variant="secondary" disabled={busy} onClick={() => onReprint(order)}>
          补打杯贴
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => onPreview(order)}>
          预览
        </Button>
      </div>
    </article>
  );
}
