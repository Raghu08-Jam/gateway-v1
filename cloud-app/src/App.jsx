import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { Activity, KeyRound, LogIn, LogOut, Shield, SlidersHorizontal, Terminal } from 'lucide-react';
import { auth, googleProvider } from './firebase.js';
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
  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState('');
  const [showBrowserLink, setShowBrowserLink] = useState(false);
  const [page, setPage] = useState(readHashRoute);

  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
  }

  useEffect(() => {
    if (window.location.hostname === '127.0.0.1') {
      const target = new URL(window.location.href);
      target.hostname = 'localhost';
      window.location.replace(target.toString());
      return undefined;
    }
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        setAuthError('');
        setShowBrowserLink(false);
      }
    });
    const onHashChange = () => setPage(readHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => {
      unsub();
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  const handleSignIn = async () => {
    if (window.location.hostname === '127.0.0.1') {
      const target = new URL(window.location.href);
      target.hostname = 'localhost';
      window.location.replace(target.toString());
      return null;
    }
    setAuthError('');
    setShowBrowserLink(false);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      return result.user;
    } catch (err) {
      const code = err?.code || '';
      if (
        window.self !== window.top ||
        [
          'auth/popup-blocked',
          'auth/popup-closed-by-user',
          'auth/cancelled-popup-request',
          'auth/unauthorized-domain',
        ].includes(code)
      ) {
        setShowBrowserLink(true);
      }
      setAuthError(err?.message || 'Sign in with Google failed.');
      return null;
    }
  };

  const navigate = (nextPage) => {
    window.location.hash = `#/${nextPage}`;
    setPage(nextPage);
  };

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
          {user ? (
            <>
              <div className="operator-tag" title={user.email || ''}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.displayName || user.email}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => signOut(auth)}
              >
                <LogOut size={14} />
                Sign out
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSignIn}>
              <LogIn size={14} />
              Sign in with Google
            </button>
          )}
        </div>
      </aside>

      <main className="main-area">
        {authError && (
          <div className="alert error" role="alert">
            <span>{authError}</span>
            {showBrowserLink && (
              <a
                href={standaloneUrl.toString()}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-sm"
              >
                Open in Browser to Sign In
              </a>
            )}
          </div>
        )}

        {page === 'dashboard' && <Dashboard user={user} onSignIn={handleSignIn} />}
        {page === 'keys' && <Keys user={user} onSignIn={handleSignIn} />}
        {page === 'settings' && <Settings user={user} onSignIn={handleSignIn} />}
        {page === 'console' && <TestConsole />}
      </main>
    </div>
  );
}
