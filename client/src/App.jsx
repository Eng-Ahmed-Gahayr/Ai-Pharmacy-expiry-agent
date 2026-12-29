import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Boxes,
  Building2,
  ChevronDown,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  PlusCircle,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { apiRequest, getToken, setToken, getActivePharmacyId, setActivePharmacyId } from './api';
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
import BranchesPage from './pages/BranchesPage';
import StockPage from './pages/StockPage';
import LandingPage from './pages/LandingPage';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [user, setUser] = useState(null);
  const [pharmacy, setPharmacy] = useState(null);
  const [branches, setBranches] = useState([]);
  const [integrations, setIntegrations] = useState({ emailConfigured: false, geminiConfigured: false });
  const [page, setPage] = useState('dashboard');
  const [batchInitialLevel, setBatchInitialLevel] = useState('');
  const [agentInitialMessage, setAgentInitialMessage] = useState('');
  const [pendingAgentMessage, setPendingAgentMessage] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const profileRef = useRef(null);

  useEffect(() => {
    if (!getToken()) {
      setAuthReady(true);
      return;
    }
    const loadAccount = async () => {
      try {
        return await apiRequest('/auth/me');
      } catch (error) {
        if (!getActivePharmacyId()) throw error;
        setActivePharmacyId('');
        return apiRequest('/auth/me');
      }
    };
    loadAccount()
      .then(data => {
        setUser(data.user);
        setPharmacy(data.pharmacy);
        setBranches(data.branches || []);
        setPage(data.user.role === 'admin' ? 'admin' : 'agent');
        if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
        if (!getActivePharmacyId() && data.pharmacy?.id) setActivePharmacyId(data.pharmacy.id);
        if (data.integrations) setIntegrations(data.integrations);
      })
      .catch(() => {
        setToken('');
        setUser(null);
        setPharmacy(null);
        setBranches([]);
        setActivePharmacyId('');
      })
      .finally(() => setAuthReady(true));
  }, []);

  useEffect(() => {
    function closeProfile(event) {
      if (event.key === 'Escape') {
        setProfileOpen(false);
      }
      if (event.type === 'pointerdown' && !profileRef.current?.contains(event.target)) {
        setProfileOpen(false);
      }
    }
    document.addEventListener('keydown', closeProfile);
    document.addEventListener('pointerdown', closeProfile);
    return () => {
      document.removeEventListener('keydown', closeProfile);
      document.removeEventListener('pointerdown', closeProfile);
    };
  }, []);

  function handleLogin(data) {
    if (data.pharmacy?.id) setActivePharmacyId(data.pharmacy.id);
    setUser(data.user);
    setPharmacy(data.pharmacy);
    setBranches(data.branches || []);
    setPage(data.user.role === 'admin' ? 'admin' : 'agent');
    setAgentInitialMessage(pendingAgentMessage);
    setPendingAgentMessage('');
    setShowLogin(false);
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    apiRequest('/auth/me')
      .then(me => {
        setPharmacy(me.pharmacy);
        setBranches(me.branches || []);
        if (me.integrations) setIntegrations(me.integrations);
      })
      .catch(() => {});
  }

  function handleLogout() {
    setToken('');
    setActivePharmacyId('');
    setUser(null);
    setPharmacy(null);
    setBranches([]);
    setPage('dashboard');
    setProfileOpen(false);
  }

  function navigate(target, opts = {}) {
    if (target === 'agent') {
      if (typeof opts.message === 'string') setAgentInitialMessage(opts.message);
      setPage('agent');
      setProfileOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (target === 'batches') setBatchInitialLevel(opts.level || '');
    setPage(target);
    setProfileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bumpRefresh() {
    setRefreshKey(k => k + 1);
  }

  function askAgentToRestock(item) {
    setAgentInitialMessage(`Available stock for ${item.name}${item.strength ? ` ${item.strength}` : ''} is ${item.availableQuantity} units; the alert threshold is ${item.lowStockThreshold}. Prepare a restock request draft. Do not guess the requested quantity; ask me for it.`);
    navigate('agent');
  }

  async function refreshAuthContext() {
    const data = await apiRequest('/auth/me');
    setUser(data.user);
    setPharmacy(data.pharmacy);
    setBranches(data.branches || []);
    bumpRefresh();
  }

  async function switchBranch(branchId) {
    setActivePharmacyId(branchId);
    try {
      const data = await apiRequest('/auth/me');
      setPharmacy(data.pharmacy);
      setBranches(data.branches || []);
      setPage('agent');
      setAgentInitialMessage('');
      bumpRefresh();
    } catch {
      setActivePharmacyId(pharmacy?.id || '');
    }
  }

  if (!authReady) {
    return <div className="min-h-screen bg-canvas flex items-center justify-center text-muted">{SO.loading}</div>;
  }

  if (!user) {
    return showLogin
      ? <LoginPage onLogin={handleLogin} onBack={() => { setPendingAgentMessage(''); setShowLogin(false); }} />
      : <LandingPage onLoginClick={message => { setPendingAgentMessage(message || ''); setShowLogin(true); }} />;
  }

  const isAdmin = user.role === 'admin';
  const isOwner = user.role === 'owner';
  const isUnpaid = !isAdmin && (pharmacy?.accountSubscriptionStatus || pharmacy?.subscriptionStatus) === 'unpaid';
  const navItems = isAdmin ? [] : [
    { id: 'dashboard', label: SO.nav.dashboard, Icon: LayoutDashboard },
    { id: 'add', label: SO.nav.add, Icon: PlusCircle },
    { id: 'batches', label: SO.nav.batches, Icon: Boxes },
    { id: 'reports', label: SO.nav.reports, Icon: FileBarChart2 },
  ];

  function navActive(id) {
    if (id === 'batches') return page === 'batches' || page === 'stock';
    if (id === 'dashboard') return page === 'dashboard' || page === 'agent';
    return page === id;
  }

  const isAgentPage = page === 'agent';

  const userInitial = user.name?.trim()?.[0]?.toLocaleUpperCase() || 'F';
  const roleLabel = isAdmin ? SO.profile.admin : isOwner ? SO.profile.owner : SO.profile.employee;

  return (
    <div className="pharmacy-app min-h-screen text-ink">
      <header className="app-topbar print:hidden">
        <div className="app-brand">
          <div className="brand-mark" aria-hidden="true"><Activity className="h-5 w-5" /></div>
          <div className="min-w-0">
            <h1>{SO.appName}</h1>
            <p>{isAdmin ? SO.admin.title : pharmacy?.name || ''}</p>
          </div>
        </div>

        <div className="app-top-actions">
          {isOwner && branches.length > 1 && (
            <label className="branch-switcher">
              <Building2 className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">{SO.branches.switch}</span>
              <select
                aria-label={SO.branches.switch}
                value={pharmacy?.id || ''}
                onChange={event => switchBranch(event.target.value)}
              >
                {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </select>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </label>
          )}

          {!isAdmin && (
            <button
              type="button"
              onClick={() => navigate('alerts')}
              className={`top-icon-button ${page === 'alerts' ? 'is-current' : ''}`}
              aria-label={SO.nav.alerts}
              title={SO.nav.alerts}
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
            </button>
          )}

          <div className="profile-wrap" ref={profileRef}>
            <button
              type="button"
              className="profile-trigger"
              aria-expanded={profileOpen}
              aria-haspopup="menu"
              onClick={() => setProfileOpen(open => !open)}
            >
              <span className="profile-avatar">{userInitial}</span>
              <span className="profile-name"><strong>{user.name}</strong><small>{roleLabel}</small></span>
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </button>
            {profileOpen && (
              <div className="profile-menu" role="menu">
                <div className="profile-menu-heading">
                  <span className="profile-avatar">{userInitial}</span>
                  <div className="min-w-0"><strong>{user.name}</strong><small>{roleLabel}</small></div>
                </div>
                {isOwner && (
                  <>
                    <button type="button" role="menuitem" onClick={() => navigate('staff')}><Users className="h-4 w-4" aria-hidden="true" />{SO.nav.staff}</button>
                    <button type="button" role="menuitem" onClick={() => navigate('branches')}><Building2 className="h-4 w-4" aria-hidden="true" />{SO.nav.branches}</button>
                  </>
                )}
                <button type="button" role="menuitem" onClick={handleLogout} className="profile-logout"><LogOut className="h-4 w-4" aria-hidden="true" />{SO.logout}</button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="app-layout">
        {navItems.length > 0 && (
          <aside className="app-sidebar print:hidden" aria-label={SO.profile.navigation}>
            <div className="sidebar-overline">{SO.profile.workspace}</div>
            <nav aria-label={SO.profile.navigation}>
              {navItems.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigate(id)}
                  className={`sidebar-link ${navActive(id) ? 'is-active' : ''}`}
                  aria-current={navActive(id) ? 'page' : undefined}
                >
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
            <div className="sidebar-footer">
              <div className="sidebar-status"><span className="status-light" />{SO.profile.pharmacyWorkspace}</div>
              <p>{pharmacy?.name || SO.appName}</p>
            </div>
          </aside>
        )}

        <main className={`app-main ${isAdmin ? 'app-main-admin' : ''} ${isAgentPage ? 'app-main-agent' : ''}`}>
          {isUnpaid && (
            <div role="alert" className="rounded-xl bg-amber-100 border border-amber-400 text-amber-950 p-3.5 text-sm mb-5">
              <div className="font-bold flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{SO.unpaidBannerTitle}</span>
              </div>
              <p className="mt-1">{SO.unpaidBannerBody}</p>
            </div>
          )}

          {isAdmin ? (
            <AdminPage />
          ) : (
            <>
              {page === 'agent' && (
                <AgentPage
                  key={pharmacy?.id || 'active-pharmacy'}
                  disabled={isUnpaid}
                  onChanged={bumpRefresh}
                  initialMessage={agentInitialMessage}
                  onInitialMessageUsed={() => setAgentInitialMessage('')}
                />
              )}
              {page === 'dashboard' && <DashboardPage user={user} pharmacy={pharmacy} onNavigate={navigate} refreshKey={refreshKey} />}
              {page === 'add' && <AddBatchPage disabled={isUnpaid} geminiConfigured={integrations.geminiConfigured} onSaved={bumpRefresh} />}
              {page === 'batches' && (
                <BatchesPage
                  key={batchInitialLevel || 'all'}
                  disabled={isUnpaid}
                  initialLevel={batchInitialLevel}
                  onChanged={bumpRefresh}
                  onCountStock={() => navigate('stock')}
                />
              )}
              {page === 'stock' && <StockPage user={user} disabled={isUnpaid} onChanged={bumpRefresh} onRestockAsk={askAgentToRestock} />}
              {page === 'alerts' && <AlertsPage user={user} disabled={isUnpaid} onChanged={bumpRefresh} onRestockAsk={askAgentToRestock} />}
              {page === 'reports' && <ReportsPage />}
              {page === 'staff' && isOwner && <StaffPage disabled={isUnpaid} />}
              {page === 'branches' && isOwner && <BranchesPage disabled={isUnpaid} onCreated={refreshAuthContext} />}
            </>
          )}
        </main>
      </div>

      {navItems.length > 0 && (
        <nav className="mobile-nav print:hidden" aria-label={SO.profile.navigation}>
          {navItems.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => navigate(id)}
              className={`mobile-nav-link ${navActive(id) ? 'is-active' : ''}`}
              aria-current={navActive(id) ? 'page' : undefined}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
