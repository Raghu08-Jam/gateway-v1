import { useState } from 'react';
import { Play } from 'lucide-react';
import { apiClient } from '../api/client.js';

export default function TestConsole() {
  const [apiKey, setApiKey] = useState('');
  const [endpoint, setEndpoint] = useState('/fast');
  const [count, setCount] = useState(20);
  const [concurrency, setConcurrency] = useState(5);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');

  const runBurst = async (event) => {
    event.preventDefault();
    const total = Math.max(1, Math.min(200, Number(count) || 1));
    const workers = Math.max(1, Math.min(40, Number(concurrency) || 1));
    setError('');
    setRunning(true);

    const summary = {
      total,
      completed: 0,
      ok: 0,
      unauthorized: 0,
      limited: 0,
      shed: 0,
      other: 0,
      latencySum: 0,
    };
    setResults({ ...summary });

    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < total) {
        nextIndex += 1;
        const { status, elapsedMs } = await apiClient.sendGatewayProbe(endpoint, apiKey.trim());
        summary.completed += 1;
        summary.latencySum += elapsedMs;
        if (status >= 200 && status < 300) summary.ok += 1;
        else if (status === 401) summary.unauthorized += 1;
        else if (status === 429) summary.limited += 1;
        else if (status === 503) summary.shed += 1;
        else summary.other += 1;
        setResults({ ...summary });
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(workers, total) }, () => worker()));
    } catch (err) {
      setError(err.message || 'Load burst failed.');
    } finally {
      setRunning(false);
    }
  };

  const avgLatency =
    results && results.completed > 0 ? (results.latencySum / results.completed).toFixed(1) : '0.0';

  return (
    <div className="stack-gap">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Test console</h1>
          <p>Send a burst of requests through the gateway and observe 200, 401, 429, and 503 counts.</p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <form onSubmit={runBurst}>
          <div className="field">
            <label htmlFor="probe-key">X-API-Key</label>
            <input
              id="probe-key"
              type="text"
              className="mono"
              placeholder="Paste raw API key (gw_...) or leave blank to test 401"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>

          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="probe-endpoint">Demo endpoint</label>
              <select
                id="probe-endpoint"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
              >
                <option value="/fast">/api/demo/fast</option>
                <option value="/slow">/api/demo/slow (500 ms)</option>
                <option value="/slow?delayMs=1200">/api/demo/slow?delayMs=1200</option>
                <option value="/fail">/api/demo/fail (500)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="probe-count">Requests (N)</label>
              <input
                id="probe-count"
                type="number"
                min="1"
                max="200"
                value={count}
                onChange={(e) => setCount(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="probe-concurrency">Concurrency</label>
              <input
                id="probe-concurrency"
                type="number"
                min="1"
                max="40"
                value={concurrency}
                onChange={(e) => setConcurrency(e.target.value)}
              />
            </div>
          </div>

          <button type="submit" className="btn btn-primary" disabled={running}>
            <Play size={14} />
            {running ? 'Sending burst...' : 'Send requests'}
          </button>
        </form>
      </div>

      {results && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              Results ({results.completed} / {results.total})
            </h2>
            <span className="pill neutral num">Avg {avgLatency} ms</span>
          </div>

          <div className="result-grid">
            <div className="result-tile ok">
              <span className="stat-label">200 OK</span>
              <strong className="num">{results.ok}</strong>
            </div>
            <div className="result-tile warn">
              <span className="stat-label">429 Limited</span>
              <strong className="num">{results.limited}</strong>
            </div>
            <div className="result-tile bad">
              <span className="stat-label">503 Shed</span>
              <strong className="num">{results.shed}</strong>
            </div>
            <div className="result-tile">
              <span className="stat-label">401 Unauth</span>
              <strong className="num">{results.unauthorized}</strong>
            </div>
            <div className="result-tile">
              <span className="stat-label">5xx / Other</span>
              <strong className="num">{results.other}</strong>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
