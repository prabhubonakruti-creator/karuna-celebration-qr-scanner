import { useEffect, useState } from 'react';
import {
  QrCode,
  Search,
  History,
  LayoutDashboard,
  Upload,
  Ticket,
  Users,
  Database,
  LogOut,
  FileSpreadsheet,
} from 'lucide-react';
import { apiRequest, getStoredToken, setStoredToken } from './api.js';
import LoginPage from './pages/LoginPage.jsx';
import ScannerPage from './pages/ScannerPage.jsx';
import SearchPage from './pages/SearchPage.jsx';
import MyHistoryPage from './pages/MyHistoryPage.jsx';
import AdminOverview from './pages/admin/AdminOverview.jsx';
import AdminImport from './pages/admin/AdminImport.jsx';
import AdminTickets from './pages/admin/AdminTickets.jsx';
import AdminHistory from './pages/admin/AdminHistory.jsx';
import AdminStaff from './pages/admin/AdminStaff.jsx';
import AdminBackup from './pages/admin/AdminBackup.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [signatureStatus, setSignatureStatus] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState('scanner');
  const [pendingManualPayload, setPendingManualPayload] = useState('');

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    apiRequest('/api/auth/me')
      .then((data) => {
        setUser(data.user);
        setSignatureStatus(data.signatureStatus);
        setActiveTab(data.user.role === 'admin' ? 'overview' : 'scanner');
      })
      .catch(() => {
        setStoredToken('');
        setUser(null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  function handleLogin(loggedInUser, sigStatus) {
    setUser(loggedInUser);
    setSignatureStatus(sigStatus);
    setActiveTab(loggedInUser.role === 'admin' ? 'overview' : 'scanner');
  }

  function handleLogout() {
    setStoredToken('');
    setUser(null);
    setActiveTab('scanner');
  }

  if (checkingAuth) {
    return (
      <div className="login-page">
        <div className="muted">Loading Karuna Celebration 2027 Verification System...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLogin={handleLogin} />;
  }

  const isAdmin = user.role === 'admin';

  const navItems = isAdmin
    ? [
        { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'scanner', label: 'Scanner', icon: QrCode },
        { id: 'import', label: 'Import Excel', icon: Upload },
        { id: 'tickets', label: 'Tickets', icon: Ticket },
        { id: 'history', label: 'History & Audit', icon: History },
        { id: 'staff', label: 'Staff', icon: Users },
        { id: 'backup', label: 'Backup', icon: Database },
      ]
    : [
        { id: 'scanner', label: 'Scanner', icon: QrCode },
        { id: 'search', label: 'Search Ticket', icon: Search },
        { id: 'my-history', label: 'My Scans', icon: History },
      ];

  const mobileItems = isAdmin ? navItems.slice(0, 5) : navItems;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand-mark">KC</div>
            <div style={{ minWidth: 0 }}>
              <div className="brand-title">KARUNA CELEBRATION 2027</div>
              <div className="brand-sub">Standalone QR Ticket Verification</div>
            </div>
          </div>

          <div className="user-pill">
            <span className="muted hide-mobile" style={{ fontSize: '0.82rem' }}>{user.fullName}</span>
            <span className={`role-chip ${user.role === 'staff' ? 'staff' : ''}`}>{user.role}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout} title="Sign Out">
              <LogOut size={15} />
              <span className="hide-mobile">Logout</span>
            </button>
          </div>
        </div>
      </header>

      <nav className="desktop-nav">
        <div className="desktop-nav-inner">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-tab ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={16} />
                {item.label}
              </button>
            );
          })}
          {isAdmin && (
            <button
              type="button"
              className={`nav-tab ${activeTab === 'search' ? 'active' : ''}`}
              onClick={() => setActiveTab('search')}
            >
              <Search size={16} /> Quick Search
            </button>
          )}
        </div>
      </nav>

      <main className="main-content">
        {activeTab === 'scanner' && (
          <ScannerPage
            signatureStatus={signatureStatus}
            pendingManualPayload={pendingManualPayload}
            onClearPendingPayload={() => setPendingManualPayload('')}
          />
        )}
        {activeTab === 'search' && (
          <SearchPage
            onSendToScanner={(ticketId) => {
              setPendingManualPayload(ticketId);
              setActiveTab('scanner');
            }}
          />
        )}
        {activeTab === 'my-history' && <MyHistoryPage />}

        {isAdmin && activeTab === 'overview' && <AdminOverview onNavigate={setActiveTab} />}
        {isAdmin && activeTab === 'import' && <AdminImport />}
        {isAdmin && activeTab === 'tickets' && <AdminTickets />}
        {isAdmin && activeTab === 'history' && <AdminHistory />}
        {isAdmin && activeTab === 'staff' && <AdminStaff currentUser={user} />}
        {isAdmin && activeTab === 'backup' && <AdminBackup signatureStatus={signatureStatus} />}
      </main>

      <nav className="mobile-nav">
        <div className="mobile-nav-inner">
          {mobileItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`mobile-tab ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={20} />
                <span>{item.id === 'history' ? 'History' : item.id === 'import' ? 'Import' : item.label}</span>
              </button>
            );
          })}
          {isAdmin && (
            <button
              type="button"
              className={`mobile-tab ${activeTab === 'staff' || activeTab === 'backup' ? 'active' : ''}`}
              onClick={() => setActiveTab(activeTab === 'staff' ? 'backup' : 'staff')}
            >
              <FileSpreadsheet size={20} />
              <span>More</span>
            </button>
          )}
        </div>
      </nav>
    </div>
  );
}
