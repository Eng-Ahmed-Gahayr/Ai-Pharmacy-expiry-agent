import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  PlusCircle,
  Boxes,
  Bell,
  FileBarChart2,
  Sparkles,
  Users,
  LogOut,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest, getToken, setToken } from './api';
import { SO } from './so';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import AddBatchPage from './pages/AddBatchPage';
import BatchesPage from './pages/BatchesPage';
import AlertsPage from './pages/AlertsPage';
import ReportsPage from './pages/ReportsPage';
import StaffPage from './pages/StaffPage';
import AgentPage from './pages/AgentPage';
import AdminPage from './pages/AdminPage';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState(null);
  const [pharmacy, setPharmacy] = useState(null);
  const [integrations, setIntegrations] = useState({ emailConfigured: false, geminiConfigured: false });
  const [page, setPage] = useState('dashboard');
  const [batchInitialLevel, setBatchInitialLevel] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!getToken()) {
      setAuthReady(true);
      return;
    }
    apiRequest('/auth/me')
      .then(data => {
        setUser(data.user);
        setPharmacy(data.pharmacy);
        if (data.integrations) setIntegrations(data.integrations);
      })
      .catch(() => {
        setToken('');
        setUser(null);
        setPharmacy(null);
      })
      .finally(() => setAuthReady(true));
  }, []);

  function handleLogin(data) {
    setUser(data.user);
    setPharmacy(data.pharmacy);
    setPage(data.user.role === 'admin' ? 'admin' : 'dashboard');
    apiRequest('/auth/me')
      .then(me => { if (me.integrations) setIntegrations(me.integrations); })
      .catch(() => {});
  }

  function handleLogout() {
    setToken('');
    setUser(null);
    setPharmacy(null);
    setPage('dashboard');
  }

  function navigate(target, opts = {}) {
    if (target === 'batches') {
      setBatchInitialLevel(opts.level || '');
    }
    setPage(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bumpRefresh() {
    setRefreshKey(k => k + 1);
  }

  if (!authReady) {
    return <div className="min-h-screen bg-canvas flex items-center justify-center text-muted">{SO.loading}</div>;
  }

  if (!user) {
    return <LoginPage onLogin={handleLogin} />;
  }

  const isAdmin = user.role === 'admin';
  const isUnpaid = !isAdmin && pharmacy?.subscriptionStatus === 'unpaid';

  const navItems = isAdmin
    ? []
    : [
      { id: 'dashboard', label: SO.nav.dashboard, Icon: LayoutDashboard },
      { id: 'add', label: SO.nav.add, Icon: PlusCircle },
      { id: 'batches', label: SO.nav.batches, Icon: Boxes },
      { id: 'alerts', label: SO.nav.alerts, Icon: Bell },
      { id: 'reports', label: SO.nav.reports, Icon: FileBarChart2 },
      { id: 'agent', label: SO.nav.agent, Icon: Sparkles },
      ...(user.role === 'owner' ? [{ id: 'staff', label: SO.nav.staff, Icon: Users }] : []),
    ];

  const isAgentPage = !isAdmin && page === 'agent';

  return (
    <div className={isAgentPage ? 'h-[100dvh] flex flex-col overflow-hidden bg-canvas text-ink' : 'min-h-screen bg-canvas text-ink pb-24 sm:pb-8'}>
      <header className={`bg-primary text-white z-40 shadow-sm print:hidden ${isAgentPage ? 'shrink-0' : 'sticky top-0'}`}>
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-bold text-base sm:text-lg truncate">{SO.appName}</h1>
            <p className="text-xs text-white/85 truncate">
              {isAdmin ? SO.admin.title : (pharmacy?.name || '')} · {user.name}
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-sm font-semibold min-h-[38px]"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{SO.logout}</span>
          </button>
        </div>

        {/* Desktop navigation tabs */}
        {navItems.length > 0 && (
          <nav className="hidden sm:block bg-primary-hover/60">
            <div className="max-w-5xl mx-auto px-4 flex gap-1 overflow-x-auto">
              {navItems.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  onClick={() => navigate(id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold border-b-2 whitespace-nowrap min-h-[42px] ${
                    page === id ? 'border-white text-white' : 'border-transparent text-white/80 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </nav>
        )}
      </header>

      <main className={isAgentPage ? 'flex-1 min-h-0 w-full max-w-5xl mx-auto px-3 py-2 flex flex-col overflow-hidden' : 'max-w-5xl mx-auto px-4 py-4 space-y-4'}>
        {isUnpaid && (
          <div role="alert" className="rounded-xl bg-amber-100 border border-amber-400 text-amber-950 p-3.5 text-sm">
            <div className="font-bold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{SO.unpaidBannerTitle}</span>
            </div>
            <p className="mt-1">{SO.unpaidBannerBody}</p>
          </div>
        )}

        {isAdmin ? (
          <AdminPage />
        ) : (
          <>
            {page === 'dashboard' && <DashboardPage onNavigate={navigate} refreshKey={refreshKey} />}
            {page === 'add' && (
              <AddBatchPage
                disabled={isUnpaid}
                geminiConfigured={integrations.geminiConfigured}
                onSaved={bumpRefresh}
              />
            )}
            {page === 'batches' && (
              <BatchesPage
                key={batchInitialLevel || 'all'}
                disabled={isUnpaid}
                initialLevel={batchInitialLevel}
                onChanged={bumpRefresh}
              />
            )}
            {page === 'alerts' && <AlertsPage user={user} disabled={isUnpaid} onChanged={bumpRefresh} />}
            {page === 'reports' && <ReportsPage />}
            {page === 'agent' && <AgentPage disabled={isUnpaid} onChanged={bumpRefresh} />}
            {page === 'staff' && user.role === 'owner' && <StaffPage disabled={isUnpaid} />}
          </>
        )}
      </main>

      {/* Mobile bottom navigation bar */}
      {navItems.length > 0 && (
        <nav className={`sm:hidden z-40 bg-card border-t border-slate-200 flex overflow-x-auto print:hidden ${isAgentPage ? 'shrink-0' : 'fixed bottom-0 inset-x-0'}`}>
          {navItems.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => navigate(id)}
              className={`flex-1 min-w-[60px] flex flex-col items-center justify-center py-2 px-1 text-[11px] font-semibold min-h-[56px] ${
                page === id ? 'text-primary bg-primary/5' : 'text-muted'
              }`}
            >
              <Icon className="h-5 w-5 mb-0.5" aria-hidden="true" />
              <span className="truncate max-w-full">{label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
