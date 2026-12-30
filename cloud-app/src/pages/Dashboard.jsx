import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { apiClient } from '../api/client.js';
import { db, handleFirestoreError, OperationType } from '../firebase.js';
import StatCard from '../components/StatCard.jsx';
import TrafficChart from '../components/TrafficChart.jsx';

function buildWindowSeries(docsByMinute, windowMinutes) {
  const nowMin = Math.floor(Date.now() / 60_000);
  const series = [];
  for (let i = windowMinutes - 1; i >= 0; i -= 1) {
    const minute = nowMin - i;
    const row = docsByMinute.get(minute);
    series.push({
      minute,
      timestamp: new Date(minute * 60_000).toISOString(),
      allowed: Number(row?.allowed || 0),
      limited: Number(row?.limited || 0),
      shed: Number(row?.shed || 0),
      errors: Number(row?.errors || 0),
    });
  }
  return series;
}

export default function Dashboard({ user, onSignIn }) {
  const [live, setLive] = useState(null);
  const [stats, setStats] = useState(() => buildWindowSeries(new Map(), 15));
  const [minutes, setMinutes] = useState(15);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const loadLive = async () => {
      try {
        const data = user ? await apiClient.getLive() : await apiClient.getPublicStatus();
        if (!active) return;
        setLive(data);
        setError('');
      } catch (err) {
        if (!active) return;
        setError(err.message || 'Failed to refresh gateway metrics.');
      }
    };
    loadLive();
    const timer = setInterval(loadLive, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user]);

  useEffect(() => {
    if (!user) {
      setStats(buildWindowSeries(new Map(), minutes));
      return undefined;
    }
    const cutoffMinute = Math.floor(Date.now() / 60_000) - minutes;
    const q = query(collection(db, 'stats'), where('minute', '>=', cutoffMinute));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const byMin = new Map();
        snap.docs.forEach((doc) => {
          const d = doc.data();
          if (typeof d?.minute === 'number') {
            byMin.set(d.minute, d);
          }
        });
        setStats(buildWindowSeries(byMin, minutes));
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'stats');
        } catch (wrapped) {
          setError(wrapped.message);
        }
      }
    );
    return () => unsub();
  }, [user, minutes]);

  const totals = stats.reduce(
    (acc, row) => ({
      allowed: acc.allowed + (row.allowed || 0),
      limited: acc.limited + (row.limited || 0),
      shed: acc.shed + (row.shed || 0),
      errors: acc.errors + (row.errors || 0),
    }),
    { allowed: 0, limited: 0, shed: 0, errors: 0 }
  );

  const inFlight = live?.inFlight ?? 0;
  const effectiveMax = live?.effectiveMaxInFlight ?? 0;
  const inFlightPct = effectiveMax > 0 ? (inFlight / effectiveMax) * 100 : 0;
  const latency = live?.avgLatencyMs ?? 0;
  const threshold = live?.latencyThresholdMs ?? 1000;
  const latencyPct = threshold > 0 ? (latency / threshold) * 100 : 0;

  return (
    <div className="stack-gap">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Live traffic</h1>
          <p>Real-time gateway concurrency, latency health, and per-minute traffic outcomes.</p>
        </div>

        <div className="status-row">
          <span className={`pill ${live?.storeHealthy === false ? 'bad' : 'ok'}`}>
            <span className="pill-dot" />
            {live?.storeHealthy === false ? 'Store degraded (fail-open)' : 'Store healthy'}
          </span>
          <span className={`pill ${live?.degraded ? 'warn' : 'neutral'}`}>
            <span className="pill-dot" />
            {live?.degraded ? 'Shedding halved' : 'Normal capacity'}
          </span>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="stats-grid">
        <StatCard
          label="In progress"
          value={inFlight}
          subtitle={`Effective max ${effectiveMax} / base ${live?.maxInFlight ?? '-'}`}
          progressPct={inFlightPct}
          tone={inFlightPct >= 80 ? 'bad' : inFlightPct >= 60 ? 'warn' : 'default'}
        />
        <StatCard
          label="Avg latency"
          value={`${latency.toFixed(1)} ms`}
          subtitle={`Degrade threshold ${threshold} ms`}
          progressPct={latencyPct}
          tone={live?.degraded ? 'bad' : latencyPct >= 75 ? 'warn' : 'default'}
        />
        <StatCard
          label={`Allowed (${minutes}m)`}
          value={user ? totals.allowed : '—'}
          subtitle={user ? `${totals.limited} rate limited (429)` : 'Sign in for history'}
        />
        <StatCard
          label={`Shed (${minutes}m)`}
          value={user ? totals.shed : '—'}
          subtitle={user ? `${totals.errors} upstream errors (5xx)` : 'Sign in for history'}
        />
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Requests per minute</h2>
            <p className="card-desc">
              Allowed, rate limited (429), load shed (503), and upstream errors (5xx).
            </p>
          </div>
          <select
            aria-label="Time window"
            style={{ width: 132 }}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          >
            <option value={5}>Last 5 min</option>
            <option value={15}>Last 15 min</option>
            <option value={30}>Last 30 min</option>
            <option value={60}>Last 60 min</option>
          </select>
        </div>

        {user ? (
          <TrafficChart stats={stats} />
        ) : (
          <div className="empty-state">
            <p style={{ margin: '0 0 12px' }}>
              Sign in with Google to view live per-minute traffic charts and create API keys.
            </p>
            <button type="button" className="btn btn-primary" onClick={onSignIn}>
              Sign in with Google
            </button>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="card-title">Active priority thresholds</h2>
        <p className="card-desc">
          Server-side API key priority controls when requests are shed with HTTP 503.
        </p>
        <div className="threshold-grid">
          <div className="threshold-item">
            <div className="threshold-head">
              <span>LOW (60%)</span>
              <span className="priority-badge priority-LOW">LOW</span>
            </div>
            <div className="threshold-limit num">{live?.lowLimit ?? '-'} in flight</div>
            <div className="threshold-note">Reports, batch jobs</div>
          </div>
          <div className="threshold-item">
            <div className="threshold-head">
              <span>NORMAL (80%)</span>
              <span className="priority-badge priority-NORMAL">NORMAL</span>
            </div>
            <div className="threshold-limit num">{live?.normalLimit ?? '-'} in flight</div>
            <div className="threshold-note">Standard API callers</div>
          </div>
          <div className="threshold-item">
            <div className="threshold-head">
              <span>HIGH (100%)</span>
              <span className="priority-badge priority-HIGH">HIGH</span>
            </div>
            <div className="threshold-limit num">{live?.highLimit ?? '-'} in flight</div>
            <div className="threshold-note">Payments, critical traffic</div>
          </div>
        </div>
      </div>
    </div>
  );
}
