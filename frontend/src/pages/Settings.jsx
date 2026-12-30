import { useEffect, useState } from 'react';
import { apiClient } from '../api/client.js';

export default function Settings({ credentials }) {
  const [maxInFlight, setMaxInFlight] = useState(200);
  const [latencyThresholdMs, setLatencyThresholdMs] = useState(1000);
  const [effectiveMax, setEffectiveMax] = useState(200);
  const [degraded, setDegraded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  useEffect(() => {
    let active = true;
    apiClient
      .getSheddingConfig(credentials)
      .then((cfg) => {
        if (!active) return;
        setMaxInFlight(cfg.maxInFlight);
        setLatencyThresholdMs(cfg.latencyThresholdMs);
        setEffectiveMax(cfg.effectiveMaxInFlight);
        setDegraded(cfg.degraded);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || 'Could not load shedding configuration.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [credentials]);

  const handleSave = async (event) => {
    event.preventDefault();
    setError('');
    setSaved('');
    const parsedMax = Number(maxInFlight);
    const parsedLatency = Number(latencyThresholdMs);
    if (!Number.isInteger(parsedMax) || parsedMax < 1) {
      setError('Maximum in-flight requests must be an integer >= 1.');
      return;
    }
    if (!Number.isFinite(parsedLatency) || parsedLatency < 50) {
      setError('Latency threshold must be at least 50 ms.');
      return;
    }
    setSaving(true);
    try {
      const updated = await apiClient.updateSheddingConfig(credentials, {
        maxInFlight: parsedMax,
        latencyThresholdMs: Math.round(parsedLatency),
      });
      setEffectiveMax(updated.effectiveMaxInFlight);
      setDegraded(updated.degraded);
      setSaved('Shedding settings saved to Redis. Other gateway nodes reload every 5 seconds.');
    } catch (err) {
      setError(err.message || 'Could not save shedding settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack-gap">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Load shedding settings</h1>
          <p>Tune global concurrency limits and automatic latency-triggered halving.</p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {saved && <div className="alert success">{saved}</div>}

      <div className="card" style={{ maxWidth: 640 }}>
        {loading ? (
          <div className="empty-state">Loading settings...</div>
        ) : (
          <form onSubmit={handleSave}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="cfg-max-inflight">Max in-flight requests</label>
                <input
                  id="cfg-max-inflight"
                  type="number"
                  min="1"
                  step="1"
                  value={maxInFlight}
                  onChange={(e) => setMaxInFlight(e.target.value)}
                  required
                />
                <span className="field-hint">
                  LOW sheds at 60%, NORMAL at 80%, HIGH at 100%.
                </span>
              </div>

              <div className="field">
                <label htmlFor="cfg-latency">Latency threshold (ms)</label>
                <input
                  id="cfg-latency"
                  type="number"
                  min="50"
                  step="10"
                  value={latencyThresholdMs}
                  onChange={(e) => setLatencyThresholdMs(e.target.value)}
                  required
                />
                <span className="field-hint">
                  When EWMA exceeds this value, effective max is halved.
                </span>
              </div>
            </div>

            <div className="threshold-grid" style={{ marginTop: 6, marginBottom: 18 }}>
              <div className="threshold-item">
                <div className="threshold-head">
                  <span>Effective max</span>
                </div>
                <div className="threshold-limit num">{effectiveMax}</div>
                <div className="threshold-note">{degraded ? 'Halved (degraded)' : 'Full capacity'}</div>
              </div>
              <div className="threshold-item">
                <div className="threshold-head">
                  <span>LOW limit</span>
                </div>
                <div className="threshold-limit num">{Math.max(1, Math.floor(effectiveMax * 0.6))}</div>
                <div className="threshold-note">60% of effective</div>
              </div>
              <div className="threshold-item">
                <div className="threshold-head">
                  <span>NORMAL limit</span>
                </div>
                <div className="threshold-limit num">{Math.max(1, Math.floor(effectiveMax * 0.8))}</div>
                <div className="threshold-note">80% of effective</div>
              </div>
            </div>

            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save settings'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
