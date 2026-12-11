import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { apiRequest } from '../lib/api';
import type { AdminCatalog, AdminOptionGroup } from '../lib/catalog-types';
import { centsToYuanInput, formatCents, yuanToCents } from '../lib/money';

type ItemDraft = {
  id?: string;
  name: string;
  priceDeltaYuan: string;
  isDefault: boolean;
  isSoldOut: boolean;
};

type GroupDraft = {
  id?: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTIPLE';
  isRequired: boolean;
  maxSelect: number;
  items: ItemDraft[];
};

function emptyGroup(): GroupDraft {
  return {
    name: '',
    selectionType: 'SINGLE',
    isRequired: true,
    maxSelect: 1,
    items: [{ name: '', priceDeltaYuan: '0.00', isDefault: true, isSoldOut: false }],
  };
}

export function OptionsPage() {
  const [catalog, setCatalog] = useState<AdminCatalog | null>(null);
  const [draft, setDraft] = useState<GroupDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setCatalog(await apiRequest<AdminCatalog>('/api/admin/catalog'));
  }, []);

  useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : '加载失败'));
  }, [load]);

  function beginEdit(group: AdminOptionGroup) {
    setDraft({
      id: group.id,
      name: group.name,
      selectionType: group.selectionType,
      isRequired: group.isRequired,
      maxSelect: group.maxSelect,
      items: group.items.map((i) => ({
        id: i.id,
        name: i.name,
        priceDeltaYuan: centsToYuanInput(i.priceDeltaCents),
        isDefault: i.isDefault,
        isSoldOut: i.isSoldOut,
      })),
    });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!draft || !draft.name.trim()) return;
    setBusy(true);
    setError(null);
    const body = {
      name: draft.name.trim(),
      selectionType: draft.selectionType,
      isRequired: draft.isRequired,
      maxSelect: draft.maxSelect,
      items: draft.items
        .filter((i) => i.name.trim())
        .map((i, index) => ({
          id: i.id,
          name: i.name.trim(),
          priceDeltaCents: yuanToCents(i.priceDeltaYuan),
          isDefault: i.isDefault,
          isSoldOut: i.isSoldOut,
          sortOrder: index,
        })),
    };
    try {
      if (draft.id) {
        await apiRequest(`/api/admin/option-groups/${draft.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await apiRequest('/api/admin/option-groups', {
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
    if (!window.confirm('确认删除该规格组？')) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/option-groups/${id}`, { method: 'DELETE' });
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
          <h1 className="font-display text-3xl text-[var(--color-brand)]">规格模板</h1>
          <p className="text-sm text-[var(--color-brand)]/65">杯型 / 温度 / 糖度等可复用选项组</p>
        </div>
        <Button onClick={() => setDraft(emptyGroup())}>新建规格组</Button>
      </header>

      {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}

      {draft ? (
        <Card>
          <form className="space-y-3" onSubmit={(e) => void onSubmit(e)}>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span>名称</span>
                <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required />
              </label>
              <label className="space-y-1 text-sm">
                <span>选择类型</span>
                <select
                  className="h-11 w-full rounded-md border border-[var(--color-brand)]/15 bg-white px-3"
                  value={draft.selectionType}
                  onChange={(e) =>
                    setDraft({ ...draft, selectionType: e.target.value as 'SINGLE' | 'MULTIPLE' })
                  }
                >
                  <option value="SINGLE">单选</option>
                  <option value="MULTIPLE">多选</option>
                </select>
              </label>
            </div>
            <div className="space-y-2">
              {draft.items.map((item, index) => (
                <div key={index} className="grid gap-2 rounded-lg border border-[var(--color-brand)]/10 p-3 md:grid-cols-4">
                  <Input
                    placeholder="选项名"
                    value={item.name}
                    onChange={(e) => {
                      const items = draft.items.slice();
                      items[index] = { ...item, name: e.target.value };
                      setDraft({ ...draft, items });
                    }}
                  />
                  <Input
                    placeholder="加价（元）"
                    value={item.priceDeltaYuan}
                    onChange={(e) => {
                      const items = draft.items.slice();
                      items[index] = { ...item, priceDeltaYuan: e.target.value };
                      setDraft({ ...draft, items });
                    }}
                  />
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.isDefault}
                      onChange={(e) => {
                        const items = draft.items.slice();
                        items[index] = { ...item, isDefault: e.target.checked };
                        setDraft({ ...draft, items });
                      }}
                    />
                    默认
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.isSoldOut}
                      onChange={(e) => {
                        const items = draft.items.slice();
                        items[index] = { ...item, isSoldOut: e.target.checked };
                        setDraft({ ...draft, items });
                      }}
                    />
                    估清
                  </label>
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setDraft({
                    ...draft,
                    items: [
                      ...draft.items,
                      { name: '', priceDeltaYuan: '0.00', isDefault: false, isSoldOut: false },
                    ],
                  })
                }
              >
                添加选项
              </Button>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                {draft.id ? '保存' : '创建'}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
                取消
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="space-y-3">
        {(catalog?.optionGroups ?? []).map((g) => (
          <Card key={g.id} className="space-y-2 !p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium text-[var(--color-brand)]">{g.name}</p>
                <p className="text-xs text-[var(--color-brand)]/55">
                  {g.selectionType === 'SINGLE' ? '单选' : '多选'} · {g.isRequired ? '必选' : '可选'}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => beginEdit(g)}>
                  编辑
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => void onDelete(g.id)}>
                  删除
                </Button>
              </div>
            </div>
            <ul className="text-sm text-[var(--color-brand)]/75">
              {g.items.map((i) => (
                <li key={i.id}>
                  {i.name}
                  {i.priceDeltaCents > 0 ? ` +${formatCents(i.priceDeltaCents)}` : ''}
                  {i.isSoldOut ? '（估清）' : ''}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}
