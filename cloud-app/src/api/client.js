import { auth } from '../firebase.js';

async function adminRequest(path, options = {}) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google first.');
  }
  const token = await user.getIdToken();
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };

  const response = await fetch(path, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (data?.message) message = data.message;
      else if (data?.error) message = data.error;
    } catch {
      // keep fallback
    }
    throw new Error(message);
  }
  if (response.status === 204) return null;
  return response.json();
}

export const apiClient = {
  async getPublicStatus() {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (!response.ok) throw new Error('Unable to reach gateway status endpoint.');
    return response.json();
  },
  getLive() {
    return adminRequest('/admin/live');
  },
  getStats(minutes = 15) {
    return adminRequest(`/admin/stats?minutes=${minutes}`);
  },
  listKeys() {
    return adminRequest('/admin/keys');
  },
  createKey(payload) {
    return adminRequest('/admin/keys', { method: 'POST', body: payload });
  },
  updateKey(id, payload) {
    return adminRequest(`/admin/keys/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload,
    });
  },
  deleteKey(id) {
    return adminRequest(`/admin/keys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  getSheddingConfig() {
    return adminRequest('/admin/config/shedding');
  },
  updateSheddingConfig(payload) {
    return adminRequest('/admin/config/shedding', {
      method: 'PUT',
      body: payload,
    });
  },
  async sendGatewayProbe(endpoint, apiKey) {
    const start = performance.now();
    try {
      const response = await fetch(`/api/demo${endpoint}`, {
        method: 'GET',
        headers: apiKey ? { 'X-API-Key': apiKey } : {},
        cache: 'no-store',
      });
      return { status: response.status, elapsedMs: performance.now() - start };
    } catch {
      return { status: 0, elapsedMs: performance.now() - start };
    }
  },
};
