import { useEffect, useState } from 'react';
import { Check, Copy, Plus, Trash2 } from 'lucide-react';
import { apiClient } from '../api/client.js';
import KeyForm from '../components/KeyForm.jsx';

export default function Keys({ credentials }) {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [createdSecret, setCreatedSecret] = useState(null);
  const [copied, setCopied] = useState(false);

  const loadKeys = async () => {
    try {
      const data = await apiClient.listKeys(credentials);
      setKeys(data);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load API keys.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKeys();
  }, [credentials]);

  const handleCreate = async (payload) => {
    setBusy(true);
    setError('');
    try {
      const created = await apiClient.createKey(credentials, payload);
      setCreatedSecret({ name: created.name, apiKey: created.apiKey });
      setCopied(false);
      setShowCreate(false);
      setNotice('');
      await loadKeys();
    } catch (err) {
      setError(err.message || 'Could not create API key.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (payload) => {
    if (!editing) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.updateKey(credentials, editing.id, payload);
      setEditing(null);
      setNotice(`Updated "${payload.name}". Changes apply immediately on this node and within 30s on other nodes.`);
      await loadKeys();
    } catch (err) {
      setError(err.message || 'Could not update API key.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEnabled = async (client) => {
    setError('');
    try {
      await apiClient.updateKey(credentials, client.id, {
        name: client.name,
        priority: client.priority,
        capacity: client.capacity,
        refillRate: client.refillRate,
        enabled: !client.enabled,
      });
      await loadKeys();
    } catch (err) {
      setError(err.message || 'Could not toggle key status.');
    }
  };

  const handleDelete = async (client) => {
    if (!window.confirm(`Revoke API key "${client.name}"? This cannot be undone.`)) {
      return;
    }
    setError('');
    try {
      await apiClient.deleteKey(credentials, client.id);
      setNotice(`Revoked "${client.name}".`);
      await loadKeys();
    } catch (err) {
      setError(err.message || 'Could not revoke API key.');
    }
  };

  const copySecret = async () => {
    if (!createdSecret?.apiKey) return;
    try {
      await navigator.clipboard.writeText(createdSecret.apiKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard API unavailable
    }
  };

  return (
    <div className="stack-gap">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>API keys</h1>
          <p>Manage client priorities and token bucket rate limits. Raw keys are hashed with SHA-256.</p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => {
            setEditing(null);
            setShowCreate((prev) => !prev);
          }}
        >
          <Plus size={15} />
          New key
        </button>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {createdSecret && (
        <div className="alert success" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong>Key created for {createdSecret.name} — copy it now (shown once)</strong>
            <button className="btn btn-secondary btn-sm" onClick={() => setCreatedSecret(null)}>
              Dismiss
            </button>
          </div>
          <div className="secret-box">
            <code>{createdSecret.apiKey}</code>
            <button className="btn btn-primary btn-sm" onClick={copySecret}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {showCreate && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Create API client</h2>
          </div>
          <KeyForm
            onSubmit={handleCreate}
            onCancel={() => setShowCreate(false)}
            submitLabel="Create key"
            busy={busy}
          />
        </div>
      )}

      {editing && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Edit {editing.name}</h2>
          </div>
          <KeyForm
            initialValue={editing}
            onSubmit={handleUpdate}
            onCancel={() => setEditing(null)}
            submitLabel="Save changes"
            busy={busy}
          />
        </div>
      )}

      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Client</th>
                <th>Priority</th>
                <th>Capacity</th>
                <th>Refill / sec</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="empty-state">
                    Loading API keys...
                  </td>
                </tr>
              ) : keys.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-state">
                    No API keys yet. Create one to test rate limiting and load shedding.
                  </td>
                </tr>
              ) : (
                keys.map((client) => (
                  <tr key={client.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{client.name}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {client.id}
                      </div>
                    </td>
                    <td>
                      <span className={`priority-badge priority-${client.priority}`}>
                        {client.priority}
                      </span>
                    </td>
                    <td className="num">{client.capacity}</td>
                    <td className="num">{client.refillRate}</td>
                    <td>
                      <span className={`pill ${client.enabled ? 'ok' : 'neutral'}`}>
                        {client.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </td>
                    <td>
                      <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setShowCreate(false);
                            setEditing(client);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleToggleEnabled(client)}
                        >
                          {client.enabled ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDelete(client)}
                          title="Revoke key"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
