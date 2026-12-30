function encodeBasic(credentials) {
  const raw = `${credentials.username}:${credentials.password}`;
  return `Basic ${btoa(raw)}`;
}

async function adminRequest(path, credentials, options = {}) {
  const headers = {
    Authorization: encodeBasic(credentials),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };

  const response = await fetch(path, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 401) {
    throw new Error('Unauthorized: invalid admin username or password.');
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (data?.message) {
        message = data.message;
      } else if (data?.error) {
        message = data.error;
      }
    } catch {
      // keep fallback message
    }
    throw new Error(message);
  }
  if (response.status === 204) {
    return null;
  }
  return response.json();
}

export const apiClient = {
  getLive(credentials) {
    return adminRequest('/admin/live', credentials);
  },
  getStats(credentials, minutes = 15) {
    return adminRequest(`/admin/stats?minutes=${minutes}`, credentials);
  },
  listKeys(credentials) {
    return adminRequest('/admin/keys', credentials);
  },
  createKey(credentials, payload) {
    return adminRequest('/admin/keys', credentials, { method: 'POST', body: payload });
  },
  updateKey(credentials, id, payload) {
    return adminRequest(`/admin/keys/${encodeURIComponent(id)}`, credentials, {
      method: 'PUT',
      body: payload,
    });
  },
  deleteKey(credentials, id) {
    return adminRequest(`/admin/keys/${encodeURIComponent(id)}`, credentials, {
      method: 'DELETE',
    });
  },
  getSheddingConfig(credentials) {
    return adminRequest('/admin/config/shedding', credentials);
  },
  updateSheddingConfig(credentials, payload) {
    return adminRequest('/admin/config/shedding', credentials, {
      method: 'PUT',
      body: payload,
    });
  },
  async sendGatewayProbe(endpoint, apiKey) {
    const start = performance.now();
    try {
      const response = await fetch(`/api/demo${endpoint}`, {
        method: 'GET',
        headers: { 'X-API-Key': apiKey },
        cache: 'no-store',
      });
      const elapsedMs = performance.now() - start;
      return { status: response.status, elapsedMs };
    } catch {
      return { status: 0, elapsedMs: performance.now() - start };
    }
  },
};
