import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCents } from '@xcoffee/shared';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { apiRequest } from '../lib/api';

type AnalyticsOverview = {
  range: string;
  revenueCents: number;
  orderCount: number;
  totalCups: number;
  avgOrderCents: number;
  dailyTrend: Array<{ date: string; revenueCents: number; orderCount: number; cups: number }>;
  topProducts: Array<{ productId: string; productName: string; cups: number; revenueCents: number }>;
  hourlyCups: Array<{ hour: number; cups: number; orderCount: number }>;
};

const RANGES = [
  { id: 'today', label: '今日' },
  { id: '7d', label: '近 7 日' },
  { id: '30d', label: '近 30 日' },
] as const;

export function AnalyticsPage() {
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('today');
  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const overview = await apiRequest<AnalyticsOverview>(`/api/admin/analytics/overview?range=${range}`);
    setData(overview);
  }, [range]);

  useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : '加载失败'));
  }, [load]);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl text-[var(--color-brand)]">经营看板</h1>
          <p className="text-sm text-[var(--color-brand)]/65">营收、出杯、热销与时段分布</p>
        </div>
        <div className="flex gap-2">
          {RANGES.map((r) => (
            <Button key={r.id} variant={range === r.id ? 'primary' : 'secondary'} onClick={() => setRange(r.id)}>
              {r.label}
            </Button>
          ))}
        </div>
      </header>

      {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['营业额', formatCents(data.revenueCents)],
              ['有效订单', String(data.orderCount)],
              ['总出杯', String(data.totalCups)],
              ['客单价', formatCents(data.avgOrderCents)],
            ].map(([label, value]) => (
              <Card key={label} className="!p-4">
                <p className="text-xs text-[var(--color-brand)]/55">{label}</p>
                <p className="mt-1 font-display text-2xl text-[var(--color-brand)]">{value}</p>
              </Card>
            ))}
          </div>

          <Card className="space-y-3">
            <h2 className="text-lg font-semibold text-[var(--color-brand)]">营收趋势</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.dailyTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#3C2A2118" />
                  <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(value) => formatCents(Number(value))} />
                  <Line type="monotone" dataKey="revenueCents" stroke="#C87D55" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card className="space-y-3">
              <h2 className="text-lg font-semibold text-[var(--color-brand)]">24h 出杯分布</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.hourlyCups}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#3C2A2118" />
                    <XAxis dataKey="hour" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="cups" fill="#3C2A21" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="space-y-3">
              <h2 className="text-lg font-semibold text-[var(--color-brand)]">热销 Top 10</h2>
              <ul className="space-y-2">
                {data.topProducts.map((p, index) => (
                  <li key={p.productId} className="flex items-center justify-between text-sm">
                    <span>
                      {index + 1}. {p.productName}
                    </span>
                    <span className="text-[var(--color-brand)]/60">
                      {p.cups} 杯 · {formatCents(p.revenueCents)}
                    </span>
                  </li>
                ))}
                {data.topProducts.length === 0 ? (
                  <li className="text-sm text-[var(--color-brand)]/45">暂无数据</li>
                ) : null}
              </ul>
            </Card>
          </div>
        </>
      ) : (
        <p className="text-sm text-[var(--color-brand)]/55">加载中…</p>
      )}
    </div>
  );
}
