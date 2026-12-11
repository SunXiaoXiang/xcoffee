import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { useAuth } from '../lib/auth';

/** Placeholder until Phase 2 Task 13 (SSE POS board). */
export function PosPage() {
  const { user, logout } = useAuth();

  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 px-4 py-8">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-[var(--color-accent)]">吧台接单台</p>
          <h1 className="font-display text-3xl text-[var(--color-brand)]">XCoffee POS</h1>
          <p className="mt-1 text-sm text-[var(--color-brand)]/70">
            已登录：{user?.displayName}（{user?.role === 'MANAGER' ? '店长' : '咖啡师'}）
          </p>
        </div>
        <Button variant="secondary" onClick={logout}>
          退出
        </Button>
      </header>

      <Card className="space-y-3">
        <h2 className="text-lg font-semibold text-[var(--color-brand)]">下一切片预告</h2>
        <p className="text-sm leading-relaxed text-[var(--color-brand)]/75">
          Task 13 将接入 SSE 实时推单、三栏看板、语音播报、估清抽屉与杯贴预览。当前切片仅交付登录与受保护路由骨架。
        </p>
      </Card>
    </div>
  );
}
