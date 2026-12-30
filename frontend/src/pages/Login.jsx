import { useState } from 'react';
import { Shield } from 'lucide-react';
import { apiClient } from '../api/client.js';

export default function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const creds = { username: username.trim(), password };
      await apiClient.getLive(creds);
      onLogin(creds);
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark">
            <Shield size={18} strokeWidth={2.2} />
          </div>
          <div>
            <h1>API Gateway v1</h1>
          </div>
        </div>
        <p className="login-subtitle">
          Sign in with your admin HTTP Basic credentials. Credentials stay in memory for this tab
          only and are never written to browser storage.
        </p>

        {error && <div className="alert error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-username">Username</label>
            <input
              id="login-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              required
            />
          </div>

          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%', marginTop: 6 }}
            disabled={busy}
          >
            {busy ? 'Verifying...' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
