import { useEffect, useState } from 'react';
import { apiClient } from '../api/client.js';
import StatCard from '../components/StatCard.jsx';
import TrafficChart from '../components/TrafficChart.jsx';

export default function Dashboard({ credentials }) {
  const [live, setLive] = useState(null);
  const [stats, setStats] = useState([]);
  const [minutes, setMinutes] = useState(15);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const [liveData, statsData] = await Promise.all([
          apiClient.getLive(credentials),
          apiClient.getStats(credentials, minutes),
        ]);
        if (!active) return;
        setLive(liveData);
        setStats(statsData);
        setError('');
      } catch (err) {
        if (!active) return;
        setError(err.message || 'Failed to refresh gateway metrics.');
      }
    };

    load();
    const timer = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [credentials, minutes]);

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
          <p>Polling gateway counters and in-flight pressure every 2 seconds.</p>
        </div>

        <div className="status-row">
          <span className={`pill ${live?.redisHealthy === false ? 'bad' : 'ok'}`}>
            <span className="pill-dot" />
            {live?.redisHealthy === false ? 'Redis down (fail-open)' : 'Redis healthy'}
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
          value={totals.allowed}
          subtitle={`${totals.limited} rate limited (429)`}
        />
        <StatCard
          label={`Shed (${minutes}m)`}
          value={totals.shed}
          subtitle={`${totals.errors} upstream errors (5xx)`}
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
        <TrafficChart stats={stats} />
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
