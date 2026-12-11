import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { navItemsForRole } from '../lib/nav';
import { Button } from './ui/button';

export function AdminShell() {
  const { user, logout } = useAuth();
  const items = user ? navItemsForRole(user.role) : [];
  const showSidebar = user?.role === 'MANAGER';

  return (
    <div className="min-h-dvh md:flex">
      {showSidebar ? (
        <aside className="flex w-full flex-col border-b border-[var(--color-brand)]/10 bg-[var(--color-brand)] text-[var(--color-cream)] md:w-56 md:border-b-0 md:border-r">
          <div className="px-4 py-5">
            <p className="text-xs tracking-[0.18em] text-[var(--color-accent)] uppercase">XCoffee</p>
            <h1 className="font-display text-2xl">店长后台</h1>
            <p className="mt-1 text-xs text-white/65">{user?.displayName}</p>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-2 pb-3 md:flex-col md:overflow-visible">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors ${
                    isActive ? 'bg-white/15 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto hidden p-3 md:block">
            <Button className="w-full" variant="secondary" onClick={logout}>
              退出登录
            </Button>
          </div>
        </aside>
      ) : null}

      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}
