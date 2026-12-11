import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { CatalogSnapshot } from '../lib/pos-types';
import { Button } from './ui/button';

type Props = {
  open: boolean;
  onClose: () => void;
};

export function SoldOutDrawer({ open, onClose }: Props) {
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    void apiRequest<CatalogSnapshot>('/api/admin/catalog')
      .then((data) => {
        if (!cancelled) setCatalog(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载菜单失败');
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  async function toggleProduct(id: string, isSoldOut: boolean) {
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/products/${id}/sold-out`, {
        method: 'PATCH',
        body: JSON.stringify({ isSoldOut: !isSoldOut }),
      });
      setCatalog((prev) =>
        prev
          ? {
              ...prev,
              products: prev.products.map((p) =>
                p.id === id ? { ...p, isSoldOut: !isSoldOut } : p,
              ),
            }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新失败');
    } finally {
      setBusyId(null);
    }
  }

  async function toggleOption(id: string, isSoldOut: boolean) {
    setBusyId(id);
    try {
      await apiRequest(`/api/admin/option-items/${id}/sold-out`, {
        method: 'PATCH',
        body: JSON.stringify({ isSoldOut: !isSoldOut }),
      });
      setCatalog((prev) =>
        prev
          ? {
              ...prev,
              optionGroups: prev.optionGroups.map((g) => ({
                ...g,
                items: g.items.map((item) =>
                  item.id === id ? { ...item, isSoldOut: !isSoldOut } : item,
                ),
              })),
            }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新失败');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col bg-[var(--color-cream)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-[var(--color-brand)]/10 px-4 py-3">
          <div>
            <h2 className="font-display text-xl text-[var(--color-brand)]">快捷估清</h2>
            <p className="text-xs text-[var(--color-brand)]/60">商品与原料一键置灰</p>
          </div>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
          {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}
          {!catalog ? (
            <p className="text-sm text-[var(--color-brand)]/60">加载中…</p>
          ) : (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-[var(--color-brand)]">商品</h3>
                {catalog.products.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => void toggleProduct(p.id, p.isSoldOut)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-3 text-left text-sm ${
                      p.isSoldOut
                        ? 'border-[var(--color-brand)]/10 bg-white/60 text-[var(--color-brand)]/45'
                        : 'border-[var(--color-brand)]/15 bg-white text-[var(--color-brand)]'
                    }`}
                  >
                    <span>{p.name}</span>
                    <span className="text-xs">{p.isSoldOut ? '已估清' : '可售'}</span>
                  </button>
                ))}
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-[var(--color-brand)]">规格原料</h3>
                {catalog.optionGroups.map((group) => (
                  <div key={group.id} className="space-y-2">
                    <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-accent)]">
                      {group.name}
                    </p>
                    {group.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void toggleOption(item.id, item.isSoldOut)}
                        className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left text-sm ${
                          item.isSoldOut
                            ? 'border-[var(--color-brand)]/10 bg-white/60 text-[var(--color-brand)]/45'
                            : 'border-[var(--color-brand)]/15 bg-white text-[var(--color-brand)]'
                        }`}
                      >
                        <span>{item.name}</span>
                        <span className="text-xs">{item.isSoldOut ? '已估清' : '可售'}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
