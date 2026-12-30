import { useState } from 'react';

export default function KeyForm({ initialValue, onSubmit, onCancel, submitLabel, busy }) {
  const [name, setName] = useState(initialValue?.name ?? '');
  const [priority, setPriority] = useState(initialValue?.priority ?? 'NORMAL');
  const [capacity, setCapacity] = useState(initialValue?.capacity ?? 10);
  const [refillRate, setRefillRate] = useState(initialValue?.refillRate ?? 2);
  const [enabled, setEnabled] = useState(initialValue?.enabled ?? true);
  const [validationError, setValidationError] = useState('');

  const handleSubmit = (event) => {
    event.preventDefault();
    const trimmed = name.trim();
    const parsedCap = Number(capacity);
    const parsedRate = Number(refillRate);

    if (!trimmed) {
      setValidationError('Client name is required.');
      return;
    }
    if (!Number.isInteger(parsedCap) || parsedCap < 1) {
      setValidationError('Bucket capacity must be a whole number of at least 1.');
      return;
    }
    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      setValidationError('Refill rate must be greater than zero.');
      return;
    }

    setValidationError('');
    onSubmit({
      name: trimmed,
      priority,
      capacity: parsedCap,
      refillRate: parsedRate,
      enabled,
    });
  };

  return (
    <form onSubmit={handleSubmit}>
      {validationError && <div className="alert error">{validationError}</div>}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="key-name">Client name</label>
          <input
            id="key-name"
            type="text"
            maxLength={80}
            placeholder="e.g. billing-service"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="key-priority">Priority tier</label>
          <select
            id="key-priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          >
            <option value="LOW">LOW (shed at 60%)</option>
            <option value="NORMAL">NORMAL (shed at 80%)</option>
            <option value="HIGH">HIGH (shed at 100%)</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="key-capacity">Token bucket capacity</label>
          <input
            id="key-capacity"
            type="number"
            min="1"
            step="1"
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
            required
          />
          <span className="field-hint">Maximum burst size (requests)</span>
        </div>

        <div className="field">
          <label htmlFor="key-refill">Refill rate (tokens / sec)</label>
          <input
            id="key-refill"
            type="number"
            min="0.01"
            step="any"
            value={refillRate}
            onChange={(e) => setRefillRate(e.target.value)}
            required
          />
          <span className="field-hint">Sustained average rate per second</span>
        </div>
      </div>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Key enabled
      </label>

      <div className="btn-row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving...' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
