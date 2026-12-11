import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { apiRequest } from '../lib/api';
import type { AdminCatalog, AdminProduct } from '../lib/catalog-types';
import { centsToYuanInput, formatCents, yuanToCents } from '../lib/money';

type Draft = {
  id?: string;
  categoryId: string;
  name: string;
  subtitle: string;
  basePriceYuan: string;
  badge: string;
  isAvailable: boolean;
  isSoldOut: boolean;
  optionGroupIds: string[];
};

const emptyDraft = (categoryId = ''): Draft => ({
  categoryId,
  name: '',
  subtitle: '',
  basePriceYuan: '28.00',
  badge: '',
  isAvailable: true,
  isSoldOut: false,
  optionGroupIds: [],
});

export function ProductsPage() {
  const [catalog, setCatalog] = useState<AdminCatalog | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const data = await apiRequest<AdminCatalog>('/api/admin/catalog');
    setCatalog(data);
  }, []);

  useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : '加载失败'));
  }, [load]);

  function beginCreate() {
    setDraft(emptyDraft(catalog?.categories[0]?.id ?? ''));
  }

  function beginEdit(product: AdminProduct) {
    setDraft({
      id: product.id,
      categoryId: product.categoryId,
      name: product.name,
      subtitle: product.subtitle ?? '',
      basePriceYuan: centsToYuanInput(product.basePriceCents),
      badge: product.badge ?? '',
      isAvailable: product.isAvailable,
      isSoldOut: product.isSoldOut,
      optionGroupIds: product.optionGroups.map((g) => g.groupId),
    });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!draft || !draft.categoryId || !draft.name.trim()) return;
    setBusy(true);
    setError(null);
    const body = {
      categoryId: draft.categoryId,
      name: draft.name.trim(),
      subtitle: draft.subtitle.trim() || null,
      basePriceCents: yuanToCents(draft.basePriceYuan),
      badge: draft.badge.trim() || null,
      isAvailable: draft.isAvailable,
      isSoldOut: draft.isSoldOut,
      optionGroups: draft.optionGroupIds.map((groupId, index) => ({
        groupId,
        sortOrder: index,
        excludedItemIds: [] as string[],
      })),
    };
    try {
      if (draft.id) {
        await apiRequest(`/api/admin/products/${draft.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiRequest('/api/admin/products', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      setDraft(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string) {
    if (!window.confirm('确认删除该商品？')) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/products/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl text-[var(--color-brand)]">商品管理</h1>
          <p className="text-sm text-[var(--color-brand)]/65">分类商品增删改、上下架与估清</p>
        </div>
        <Button onClick={beginCreate}>新建商品</Button>
      </header>

      {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}

      {draft ? (
        <Card>
          <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => void onSubmit(e)}>
            <label className="space-y-1 text-sm">
              <span>名称</span>
              <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required />
            </label>
            <label className="space-y-1 text-sm">
              <span>分类</span>
              <select
                className="h-11 w-full rounded-md border border-[var(--color-brand)]/15 bg-white px-3"
                value={draft.categoryId}
                onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
              >
                {(catalog?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span>副标题</span>
              <Input value={draft.subtitle} onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">
              <span>基础价（元）</span>
              <Input
                value={draft.basePriceYuan}
                onChange={(e) => setDraft({ ...draft, basePriceYuan: e.target.value })}
                required
              />
            </label>
            <label className="space-y-1 text-sm md:col-span-2">
              <span>规格组</span>
              <div className="flex flex-wrap gap-2 pt-1">
                {(catalog?.optionGroups ?? []).map((g) => {
                  const checked = draft.optionGroupIds.includes(g.id);
                  return (
                    <label key={g.id} className="inline-flex items-center gap-2 rounded-md border px-2 py-1 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setDraft({
                            ...draft,
                            optionGroupIds: checked
                              ? draft.optionGroupIds.filter((id) => id !== g.id)
                              : [...draft.optionGroupIds, g.id],
                          })
                        }
                      />
                      {g.name}
                    </label>
                  );
                })}
              </div>
            </label>
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.isAvailable}
                onChange={(e) => setDraft({ ...draft, isAvailable: e.target.checked })}
              />
              上架
            </label>
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.isSoldOut}
                onChange={(e) => setDraft({ ...draft, isSoldOut: e.target.checked })}
              />
              今日估清
            </label>
            <div className="flex gap-2 md:col-span-2">
              <Button type="submit" disabled={busy}>
                {draft.id ? '保存修改' : '创建'}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setDraft(null)}>
                取消
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="space-y-2">
        {(catalog?.products ?? []).map((p) => (
          <Card key={p.id} className="flex flex-wrap items-center justify-between gap-3 !p-4">
            <div>
              <p className="font-medium text-[var(--color-brand)]">
                {p.name}
                {!p.isAvailable ? (
                  <span className="ml-2 text-xs text-[var(--color-brand)]/45">已下架</span>
                ) : null}
                {p.isSoldOut ? <span className="ml-2 text-xs text-[var(--color-danger)]">估清</span> : null}
              </p>
              <p className="text-sm text-[var(--color-brand)]/60">
                {formatCents(p.basePriceCents)} · 分类{' '}
                {catalog?.categories.find((c) => c.id === p.categoryId)?.name ?? p.categoryId}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => beginEdit(p)}>
                编辑
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => void onDelete(p.id)}>
                删除
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
