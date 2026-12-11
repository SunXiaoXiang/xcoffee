import type { CupLabelPayload } from '@xcoffee/shared';
import type { PrintJobRow } from '../lib/pos-types';
import { Button } from './ui/button';

type Props = {
  open: boolean;
  orderLabel: string;
  jobs: PrintJobRow[];
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
};

function isCupLabelPayload(value: unknown): value is CupLabelPayload {
  return !!value && typeof value === 'object' && 'productName' in value && 'pickupCode' in value;
}

export function CupLabelPreview({ open, orderLabel, jobs, loading, error, onClose }: Props) {
  if (!open) return null;

  const labelJobs = jobs.filter((j) => j.jobType === 'LABEL_CUP');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-[var(--color-cream)] p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-[var(--color-brand)]">虚拟杯贴预览</h2>
            <p className="text-sm text-[var(--color-brand)]/65">{orderLabel}</p>
          </div>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </header>

        {loading ? <p className="text-sm text-[var(--color-brand)]/60">加载打印任务…</p> : null}
        {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}

        {!loading && !error && labelJobs.length === 0 ? (
          <p className="text-sm text-[var(--color-brand)]/60">暂无杯贴打印记录</p>
        ) : null}

        <div className="space-y-3">
          {labelJobs.map((job) => {
            const payload = Array.isArray(job.payload) ? job.payload : [job.payload];
            return (
              <div key={job.id} className="space-y-2">
                <p className="text-xs text-[var(--color-brand)]/55">
                  任务 {job.id.slice(0, 8)} · {job.status}
                  {job.errorMessage ? ` · ${job.errorMessage}` : ''}
                </p>
                {payload.filter(isCupLabelPayload).map((label, idx) => (
                  <div
                    key={`${job.id}-${idx}`}
                    className="rounded-xl border-2 border-[var(--color-brand)] bg-white p-4 text-[var(--color-brand)]"
                  >
                    <div className="flex items-start justify-between">
                      <p className="font-display text-4xl">{label.pickupCode}</p>
                      <p className="text-sm">
                        {label.cupIndex}/{label.totalCups}
                      </p>
                    </div>
                    <p className="mt-3 text-lg font-semibold">{label.productName}</p>
                    <p className="mt-1 text-sm text-[var(--color-brand)]/70">{label.optionsText || '标准出品'}</p>
                    <div className="mt-3 flex justify-between text-xs text-[var(--color-brand)]/55">
                      <span>{label.diningType === 'DINE_IN' ? '堂食' : '打包'}</span>
                      <span>{label.paidAtText}</span>
                    </div>
                    {label.remark ? (
                      <p className="mt-2 rounded bg-[var(--color-cream)] px-2 py-1 text-xs">备注：{label.remark}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
