import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { apiRequest } from '../lib/api';

type StoreInfo = {
  id: string;
  name: string;
  announcement: string | null;
  isOpen: boolean;
  businessHours: { start: string; end: string };
  pickupPrefix: string;
  qrCodeUrl: string | null;
  banners: Array<{ title: string; imageUrl: string; linkProductId?: string }>;
  address: string | null;
  phone: string | null;
};

type PrinterRow = {
  id: string;
  name: string;
  vendor: 'FEIE' | 'XPYUN' | 'MOCK_PREVIEW';
  printerType: 'LABEL_CUP' | 'RECEIPT';
  autoPrint: boolean;
  isEnabled: boolean;
};

type StaffRow = {
  id: string;
  username: string;
  displayName: string;
  role: 'MANAGER' | 'BARISTA';
  isActive: boolean;
};

export function SettingsPage() {
  const [store, setStore] = useState<StoreInfo | null>(null);
  const [printers, setPrinters] = useState<PrinterRow[]>([]);
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [staffForm, setStaffForm] = useState({
    username: '',
    password: '',
    displayName: '',
    role: 'BARISTA' as 'MANAGER' | 'BARISTA',
  });

  const load = useCallback(async () => {
    const [storeRes, printersRes, staffRes] = await Promise.all([
      apiRequest<{ store: StoreInfo }>('/api/admin/store'),
      apiRequest<{ printers: PrinterRow[] }>('/api/admin/printers'),
      apiRequest<{ staff: StaffRow[] }>('/api/admin/staff'),
    ]);
    setStore(storeRes.store);
    setPrinters(printersRes.printers);
    setStaff(staffRes.staff);
  }, []);

  useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : '加载失败'));
  }, [load]);

  async function saveStore(event: FormEvent) {
    event.preventDefault();
    if (!store) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest('/api/admin/store', {
        method: 'PATCH',
        body: JSON.stringify({
          name: store.name,
          announcement: store.announcement,
          isOpen: store.isOpen,
          businessHours: store.businessHours,
          pickupPrefix: store.pickupPrefix,
          address: store.address,
          phone: store.phone,
          banners: store.banners,
        }),
      });
      setMessage('门店设置已保存');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function generateQr() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ qrCodeUrl: string }>('/api/admin/store/qrcode', { method: 'POST' });
      setStore((prev) => (prev ? { ...prev, qrCodeUrl: res.qrCodeUrl } : prev));
      setMessage('小程序码已生成');
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成失败');
    } finally {
      setBusy(false);
    }
  }

  async function testPrinter(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; error?: string }>(`/api/admin/printers/${id}/test`, {
        method: 'POST',
      });
      setMessage(res.ok ? '测试打印成功' : res.error || '测试失败');
    } catch (err) {
      setError(err instanceof Error ? err.message : '测试失败');
    } finally {
      setBusy(false);
    }
  }

  async function createStaff(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiRequest('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify(staffForm),
      });
      setStaffForm({ username: '', password: '', displayName: '', role: 'BARISTA' });
      setMessage('员工已创建');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建员工失败');
    } finally {
      setBusy(false);
    }
  }

  async function toggleStaffActive(row: StaffRow) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/staff/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !row.isActive }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新员工失败');
    } finally {
      setBusy(false);
    }
  }

  if (!store) {
    return <p className="p-6 text-sm text-[var(--color-brand)]/55">加载门店设置…</p>;
  }

  return (
    <div className="space-y-4 p-4 md:p-6">
      <header>
        <h1 className="font-display text-3xl text-[var(--color-brand)]">门店设置</h1>
        <p className="text-sm text-[var(--color-brand)]/65">营业开关、时段、小程序码、打印机与员工</p>
      </header>

      {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}
      {message ? <p className="text-sm text-[var(--color-success)]">{message}</p> : null}

      <Card>
        <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => void saveStore(e)}>
          <label className="space-y-1 text-sm">
            <span>门店名称</span>
            <Input value={store.name} onChange={(e) => setStore({ ...store, name: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm">
            <span>取餐号前缀</span>
            <Input
              value={store.pickupPrefix}
              onChange={(e) => setStore({ ...store, pickupPrefix: e.target.value })}
              maxLength={3}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>营业开始</span>
            <Input
              value={store.businessHours.start}
              onChange={(e) =>
                setStore({ ...store, businessHours: { ...store.businessHours, start: e.target.value } })
              }
              placeholder="08:00"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>营业结束</span>
            <Input
              value={store.businessHours.end}
              onChange={(e) =>
                setStore({ ...store, businessHours: { ...store.businessHours, end: e.target.value } })
              }
              placeholder="22:00"
            />
          </label>
          <label className="space-y-1 text-sm md:col-span-2">
            <span>公告</span>
            <Input
              value={store.announcement ?? ''}
              onChange={(e) => setStore({ ...store, announcement: e.target.value })}
            />
          </label>
          <label className="inline-flex items-center gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              checked={store.isOpen}
              onChange={(e) => setStore({ ...store, isOpen: e.target.checked })}
            />
            营业中（关闭即打烊）
          </label>
          <div className="md:col-span-2">
            <Button type="submit" disabled={busy}>
              保存门店设置
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-[var(--color-brand)]">门店小程序码</h2>
          <Button variant="secondary" disabled={busy} onClick={() => void generateQr()}>
            生成 / 刷新
          </Button>
        </div>
        {store.qrCodeUrl ? (
          <div className="space-y-2">
            <img src={store.qrCodeUrl} alt="门店小程序码" className="h-48 w-48 rounded-lg border bg-white object-contain" />
            <a className="text-sm text-[var(--color-accent)] underline" href={store.qrCodeUrl} download>
              下载 PNG
            </a>
          </div>
        ) : (
          <p className="text-sm text-[var(--color-brand)]/55">尚未生成</p>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-semibold text-[var(--color-brand)]">云打印机</h2>
        {printers.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <div className="text-sm">
              <p className="font-medium">{p.name}</p>
              <p className="text-xs text-[var(--color-brand)]/55">
                {p.vendor} · {p.printerType === 'LABEL_CUP' ? '杯贴' : '小票'} ·{' '}
                {p.isEnabled ? '启用' : '停用'}
              </p>
            </div>
            <Button variant="secondary" disabled={busy} onClick={() => void testPrinter(p.id)}>
              测试打印
            </Button>
          </div>
        ))}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-semibold text-[var(--color-brand)]">员工权限</h2>
        <ul className="space-y-2">
          {staff.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <span>
                {row.displayName}（{row.username}）· {row.role === 'MANAGER' ? '店长' : '咖啡师'}
                {!row.isActive ? ' · 已停用' : ''}
              </span>
              <Button variant="ghost" disabled={busy} onClick={() => void toggleStaffActive(row)}>
                {row.isActive ? '停用' : '启用'}
              </Button>
            </li>
          ))}
        </ul>
        <form className="grid gap-2 md:grid-cols-2" onSubmit={(e) => void createStaff(e)}>
          <Input
            placeholder="用户名"
            value={staffForm.username}
            onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value })}
            required
          />
          <Input
            placeholder="显示名"
            value={staffForm.displayName}
            onChange={(e) => setStaffForm({ ...staffForm, displayName: e.target.value })}
            required
          />
          <Input
            type="password"
            placeholder="密码"
            value={staffForm.password}
            onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
            required
          />
          <select
            className="h-11 rounded-md border border-[var(--color-brand)]/15 bg-white px-3 text-sm"
            value={staffForm.role}
            onChange={(e) =>
              setStaffForm({ ...staffForm, role: e.target.value as 'MANAGER' | 'BARISTA' })
            }
          >
            <option value="BARISTA">咖啡师</option>
            <option value="MANAGER">店长</option>
          </select>
          <Button type="submit" disabled={busy} className="md:col-span-2">
            新增员工
          </Button>
        </form>
      </Card>
    </div>
  );
}
