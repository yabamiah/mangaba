import { BookOpen, Compass, Library, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RouteState } from '../app/navigation';

const tabs = [
  { page: 'home', label: 'Continuar lendo', Icon: BookOpen },
  { page: 'library', label: 'Biblioteca', Icon: Library },
  { page: 'search', label: 'Buscar', Icon: Search },
  { page: 'discover', label: 'Descobrir', Icon: Compass },
] as const;

export function AndroidShell({
  route,
  onNavigate,
  children,
}: {
  route: RouteState;
  onNavigate: (route: RouteState) => void;
  children: ReactNode;
}) {
  if (route.page === 'reader') return <main className="android-reader">{children}</main>;
  const activePage = route.page === 'manga' && route.fromPage ? route.fromPage : route.page;
  return (
    <div className="android-shell">
      <main>{children}</main>
      <nav aria-label="Navegação principal">
        {tabs.map(({ page, label, Icon }) => {
          const active = activePage === page;
          return (
            <button
              key={page}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => !active && onNavigate({ page })}
            >
              <span className="android-nav-pill">
                <Icon size={20} strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
              </span>
              <span className="android-nav-label">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
