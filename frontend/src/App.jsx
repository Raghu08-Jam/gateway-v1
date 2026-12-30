import { useEffect, useState } from 'react';
import { Activity, KeyRound, LogOut, Shield, SlidersHorizontal, Terminal } from 'lucide-react';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Keys from './pages/Keys.jsx';
import Settings from './pages/Settings.jsx';
import TestConsole from './pages/TestConsole.jsx';

const PAGES = [
  { id: 'dashboard', label: 'Dashboard', icon: Activity },
  { id: 'keys', label: 'API keys', icon: KeyRound },
  { id: 'settings', label: 'Settings', icon: SlidersHorizontal },
  { id: 'console', label: 'Test console', icon: Terminal },
];

function readHashRoute() {
  const clean = window.location.hash.replace(/^#\/?/, '');
  return PAGES.some((p) => p.id === clean) ? clean : 'dashboard';
}

export default function App() {
  // Credentials live only in React memory (never persisted to storage)
  const [credentials, setCredentials] = useState(null);
  const [page, setPage] = useState(readHashRoute);

  useEffect(() => {
    const onHashChange = () => setPage(readHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (nextPage) => {
    window.location.hash = `#/${nextPage}`;
    setPage(nextPage);
  };

  if (!credentials) {
    return <Login onLogin={setCredentials} />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <div className="sidebar-brand">
            <div className="brand-mark">
              <Shield size={17} strokeWidth={2.2} />
            </div>
            <div>
              <div className="sidebar-brand-title">API Gateway v1</div>
              <div className="sidebar-brand-sub">Control Plane</div>
            </div>
          </div>

          <nav className="nav-list" aria-label="Primary">
            {PAGES.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-btn ${page === item.id ? 'active' : ''}`}
                  onClick={() => navigate(item.id)}
                >
                  <Icon size={16} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="operator-tag">
            <span>Signed in</span>
            <strong className="mono">{credentials.username}</strong>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setCredentials(null)}
          >
            <LogOut size={14} />
            Sign out
          </button>
        </div>
      </aside>

      <main className="main-area">
        {page === 'dashboard' && <Dashboard credentials={credentials} />}
        {page === 'keys' && <Keys credentials={credentials} />}
        {page === 'settings' && <Settings credentials={credentials} />}
        {page === 'console' && <TestConsole />}
      </main>
    </div>
  );
}
