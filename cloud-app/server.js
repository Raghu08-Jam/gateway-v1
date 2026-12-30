import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
);

const ADMIN_EMAIL = 'k.raghavendra0806@gmail.com';
const PRIORITY_RATIOS = { LOW: 0.6, NORMAL: 0.8, HIGH: 1.0 };
const KEY_CACHE_TTL_MS = 30_000;
const SHED_CONFIG_TTL_MS = 5_000;
const DEFAULT_SHEDDING = { maxInFlight: 200, latencyThresholdMs: 1000 };

const adminApp = initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);
const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// In-memory state (mirrors Spring Boot Gateway filters)
const keyCache = new Map(); // sha256 -> { value, expiresAt }
let sheddingConfig = { ...DEFAULT_SHEDDING };
let sheddingConfigLoadedAt = 0;
let inFlight = 0;
let avgLatencyMs = 0;
let storeHealthy = true;

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function generateRawKey() {
  return `gw_${crypto.randomBytes(24).toString('base64url')}`;
}

function isAdmin(user) {
  return Boolean(user && user.email === ADMIN_EMAIL && user.email_verified === true);
}

function getEffectiveMaxInFlight() {
  if (avgLatencyMs > sheddingConfig.latencyThresholdMs) {
    return Math.max(1, Math.floor(sheddingConfig.maxInFlight / 2));
  }
  return sheddingConfig.maxInFlight;
}

function limitForPriority(priority) {
  const ratio = PRIORITY_RATIOS[priority] ?? PRIORITY_RATIOS.NORMAL;
  return Math.max(1, Math.floor(getEffectiveMaxInFlight() * ratio));
}

function recordLatency(ms) {
  if (!Number.isFinite(ms) || ms < 0) return;
  avgLatencyMs = 0.9 * avgLatencyMs + 0.1 * ms;
}

function currentEpochMinute() {
  return Math.floor(Date.now() / 60_000);
}

async function withTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Store operation timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function refreshSheddingConfig(force = false) {
  const now = Date.now();
  if (!force && now - sheddingConfigLoadedAt < SHED_CONFIG_TTL_MS) {
    return sheddingConfig;
  }
  sheddingConfigLoadedAt = now;
  try {
    const snap = await withTimeout(db.collection('config').doc('shedding').get(), 600);
    storeHealthy = true;
    if (snap.exists) {
      const data = snap.data();
      const maxInFlight = Number(data?.maxInFlight);
      const latencyThresholdMs = Number(data?.latencyThresholdMs);
      if (Number.isInteger(maxInFlight) && maxInFlight >= 1 && Number.isFinite(latencyThresholdMs) && latencyThresholdMs >= 50) {
        sheddingConfig = { maxInFlight, latencyThresholdMs: Math.round(latencyThresholdMs) };
      }
    }
  } catch (err) {
    storeHealthy = false;
    console.warn('Keeping cached shedding config:', err?.message || err);
  }
  return sheddingConfig;
}

function recordStat(field) {
  const minute = currentEpochMinute();
  const docRef = db.collection('stats').doc(String(minute));
  docRef
    .set(
      {
        minute,
        timestamp: new Date(minute * 60_000).toISOString(),
        allowed: field === 'allowed' ? FieldValue.increment(1) : FieldValue.increment(0),
        limited: field === 'limited' ? FieldValue.increment(1) : FieldValue.increment(0),
        shed: field === 'shed' ? FieldValue.increment(1) : FieldValue.increment(0),
        errors: field === 'errors' ? FieldValue.increment(1) : FieldValue.increment(0),
      },
      { merge: true }
    )
    .then(() => {
      storeHealthy = true;
    })
    .catch((err) => {
      storeHealthy = false;
      console.warn(`Failed to increment stat ${field}:`, err?.message || err);
    });
}

async function lookupApiKey(rawKey) {
  const hash = sha256Hex(rawKey.trim());
  const cached = keyCache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    return { client: cached.value, hash };
  }
  const snap = await withTimeout(db.collection('apiKeyHashes').doc(hash).get(), 800);
  storeHealthy = true;
  const value = snap.exists ? snap.data() : null;
  keyCache.set(hash, { value, expiresAt: Date.now() + KEY_CACHE_TTL_MS });
  return { client: value, hash };
}

async function checkTokenBucket(client) {
  const bucketRef = db.collection('buckets').doc(client.id);
  const capacity = Number(client.capacity);
  const rate = Number(client.refillRate);

  try {
    const decision = await withTimeout(
      db.runTransaction(async (tx) => {
        const nowSec = Date.now() / 1000;
        const snap = await tx.get(bucketRef);
        const data = snap.exists ? snap.data() : null;
        let tokens = typeof data?.tokens === 'number' ? data.tokens : capacity;
        const ts = typeof data?.ts === 'number' ? data.ts : nowSec;
        tokens = Math.min(capacity, tokens + Math.max(0, nowSec - ts) * rate);

        let allowed = false;
        if (tokens >= 1) {
          tokens -= 1;
          allowed = true;
        }
        tx.set(bucketRef, { tokens, ts: nowSec });
        return { allowed, remainingTokens: Math.floor(tokens), failOpen: false };
      }),
      1200
    );
    storeHealthy = true;
    return decision;
  } catch (err) {
    storeHealthy = false;
    console.warn(`Token bucket store error for client=${client.id}; failing open:`, err?.message || err);
    return { allowed: true, remainingTokens: capacity, failOpen: true };
  }
}

function validateKeyPayload(body, requireEnabled) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const priority = body?.priority;
  const capacity = Number(body?.capacity);
  const refillRate = Number(body?.refillRate);
  const enabled = body?.enabled === undefined ? true : body.enabled;

  if (!name || name.length > 80) {
    return { error: 'name is required and must be 80 characters or fewer.' };
  }
  if (!['LOW', 'NORMAL', 'HIGH'].includes(priority)) {
    return { error: 'priority must be LOW, NORMAL, or HIGH.' };
  }
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 1_000_000) {
    return { error: 'capacity must be an integer between 1 and 1,000,000.' };
  }
  if (!Number.isFinite(refillRate) || refillRate <= 0 || refillRate > 100_000) {
    return { error: 'refillRate must be greater than zero.' };
  }
  if (requireEnabled && typeof enabled !== 'boolean') {
    return { error: 'enabled must be a boolean.' };
  }
  return {
    data: {
      name,
      priority,
      capacity,
      refillRate,
      enabled: Boolean(enabled),
    },
  };
}

// Verify Firebase ID token for /admin/** routes
async function requireAuth(req, res, next) {
  const header = req.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ status: 401, error: 'Unauthorized', message: 'Sign in with Google to access admin APIs.' });
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ status: 401, error: 'Unauthorized', message: 'Missing bearer token.' });
  }
  try {
    req.user = await adminAuth.verifyIdToken(token);
    return next();
  } catch {
    return res.status(401).json({ status: 401, error: 'Unauthorized', message: 'Invalid or expired session token.' });
  }
}

// Public health endpoint
app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok' });
});

// Public live snapshot for dashboard landing view (non-sensitive aggregate counters only)
app.get('/api/status', async (_req, res) => {
  await refreshSheddingConfig(false);
  const effectiveMaxInFlight = getEffectiveMaxInFlight();
  res.json({
    inFlight,
    avgLatencyMs: Math.round(avgLatencyMs * 100) / 100,
    maxInFlight: sheddingConfig.maxInFlight,
    effectiveMaxInFlight,
    latencyThresholdMs: sheddingConfig.latencyThresholdMs,
    degraded: avgLatencyMs > sheddingConfig.latencyThresholdMs,
    storeHealthy,
    lowLimit: limitForPriority('LOW'),
    normalLimit: limitForPriority('NORMAL'),
    highLimit: limitForPriority('HIGH'),
  });
});

// Gateway pipeline: /api/demo/*
app.use('/api/demo', async (req, res) => {
  const rawKey = req.get('X-API-Key');
  if (!rawKey || !rawKey.trim()) {
    return res.status(401).json({ status: 401, error: 'Unauthorized', message: 'Missing X-API-Key header' });
  }

  // 1. API Key Filter
  let client;
  try {
    const resolved = await lookupApiKey(rawKey);
    client = resolved.client;
  } catch (err) {
    storeHealthy = false;
    console.warn('Auth lookup unavailable:', err?.message || err);
    res.set('Retry-After', '1');
    return res.status(503).json({
      status: 503,
      error: 'Service Unavailable',
      message: 'Authentication store temporarily unavailable',
    });
  }

  if (!client) {
    return res.status(401).json({ status: 401, error: 'Unauthorized', message: 'Invalid API key' });
  }
  if (!client.enabled) {
    return res.status(401).json({ status: 401, error: 'Unauthorized', message: 'API key is disabled' });
  }

  // 2. Load Shedding Filter (memory-only before rate limiting)
  await refreshSheddingConfig(false);
  const priorityLimit = limitForPriority(client.priority);
  if (inFlight >= priorityLimit) {
    recordStat('shed');
    res.set('Retry-After', '1');
    res.set('X-Load-Shed', 'true');
    res.set('X-Client-Priority', client.priority);
    return res.status(503).json({
      status: 503,
      error: 'Service Unavailable',
      message: `Gateway is overloaded for priority ${client.priority}`,
    });
  }

  inFlight += 1;
  const startMs = Date.now();
  let finalized = false;
  let rateLimited = false;

  const finalize = (aborted) => {
    if (finalized) return;
    finalized = true;
    inFlight = Math.max(0, inFlight - 1);
    if (rateLimited || aborted) return;
    recordLatency(Date.now() - startMs);
    if (res.statusCode >= 500) {
      recordStat('errors');
    } else {
      recordStat('allowed');
    }
  };

  res.on('finish', () => finalize(false));
  res.on('close', () => finalize(!res.writableEnded));

  // 3. Rate Limit Filter (atomic token bucket)
  const decision = await checkTokenBucket(client);
  res.set('X-RateLimit-Limit', String(client.capacity));
  res.set('X-RateLimit-Remaining', String(decision.remainingTokens));
  if (decision.failOpen) {
    res.set('X-RateLimit-Fallback', 'fail-open');
  }
  if (!decision.allowed) {
    rateLimited = true;
    recordStat('limited');
    const retryAfter = Math.max(1, Math.ceil(1 / Number(client.refillRate)));
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({
      status: 429,
      error: 'Too Many Requests',
      message: `Rate limit exceeded for client ${client.name}`,
    });
  }

  // 4. Built-in demo backend routes (/fast, /slow, /fail)
  if (req.path === '/fast') {
    return res.json({
      endpoint: 'fast',
      status: 'ok',
      client: client.name,
      priority: client.priority,
      timestamp: new Date().toISOString(),
    });
  }

  if (req.path === '/slow') {
    const requested = Number(req.query.delayMs ?? 500);
    const delayMs = Number.isFinite(requested) ? Math.max(50, Math.min(3000, requested)) : 500;
    const timer = setTimeout(() => {
      if (!res.writableEnded) {
        res.json({
          endpoint: 'slow',
          status: 'ok',
          delayMs,
          client: client.name,
          priority: client.priority,
          timestamp: new Date().toISOString(),
        });
      }
    }, delayMs);
    req.on('close', () => clearTimeout(timer));
    return;
  }

  if (req.path === '/fail') {
    return res.status(500).json({
      endpoint: 'fail',
      status: 'error',
      error: 'Simulated backend failure',
      timestamp: new Date().toISOString(),
    });
  }

  return res.status(404).json({
    status: 404,
    error: 'Not Found',
    message: `Unknown demo endpoint: ${req.path}`,
  });
});

// Admin API (Firebase Auth ID token required)
app.get('/admin/live', requireAuth, async (req, res) => {
  await refreshSheddingConfig(false);
  res.json({
    inFlight,
    avgLatencyMs: Math.round(avgLatencyMs * 100) / 100,
    maxInFlight: sheddingConfig.maxInFlight,
    effectiveMaxInFlight: getEffectiveMaxInFlight(),
    latencyThresholdMs: sheddingConfig.latencyThresholdMs,
    degraded: avgLatencyMs > sheddingConfig.latencyThresholdMs,
    storeHealthy,
    lowLimit: limitForPriority('LOW'),
    normalLimit: limitForPriority('NORMAL'),
    highLimit: limitForPriority('HIGH'),
    isAdmin: isAdmin(req.user),
  });
});

app.get('/admin/stats', requireAuth, async (req, res) => {
  const rawMinutes = Number(req.query.minutes ?? 15);
  const window = Number.isFinite(rawMinutes) ? Math.max(1, Math.min(60, Math.floor(rawMinutes))) : 15;
  const nowMin = currentEpochMinute();
  const minutes = [];
  for (let i = window - 1; i >= 0; i -= 1) {
    minutes.push(nowMin - i);
  }

  try {
    const refs = minutes.map((m) => db.collection('stats').doc(String(m)));
    const snaps = await db.getAll(...refs);
    storeHealthy = true;
    const result = snaps.map((snap, idx) => {
      const m = minutes[idx];
      const d = snap.exists ? snap.data() : {};
      return {
        minute: m,
        timestamp: new Date(m * 60_000).toISOString(),
        allowed: Number(d?.allowed || 0),
        limited: Number(d?.limited || 0),
        shed: Number(d?.shed || 0),
        errors: Number(d?.errors || 0),
      };
    });
    return res.json(result);
  } catch (err) {
    storeHealthy = false;
    return res.status(500).json({ error: 'Stats unavailable', message: err?.message || 'Failed to read stats' });
  }
});

app.get('/admin/keys', requireAuth, async (req, res) => {
  try {
    const query = isAdmin(req.user)
      ? db.collection('apiKeys')
      : db.collection('apiKeys').where('ownerId', '==', req.user.uid);
    const snap = await query.get();
    const keys = snap.docs
      .map((doc) => doc.data())
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return res.json(keys);
  } catch (err) {
    return res.status(500).json({ error: 'Keys unavailable', message: err?.message || 'Failed to list keys' });
  }
});

app.post('/admin/keys', requireAuth, async (req, res) => {
  const { data, error } = validateKeyPayload(req.body, false);
  if (error) {
    return res.status(400).json({ status: 400, error: 'Bad Request', message: error });
  }

  const id = crypto.randomUUID();
  const apiKey = generateRawKey();
  const hash = sha256Hex(apiKey);
  const createdAt = new Date().toISOString();

  const clientDoc = {
    id,
    ownerId: req.user.uid,
    name: data.name,
    priority: data.priority,
    capacity: data.capacity,
    refillRate: data.refillRate,
    enabled: data.enabled,
    createdAt,
  };

  const hashDoc = {
    id,
    ownerId: req.user.uid,
    name: data.name,
    priority: data.priority,
    capacity: data.capacity,
    refillRate: data.refillRate,
    enabled: data.enabled,
  };

  try {
    const batch = db.batch();
    batch.set(db.collection('apiKeys').doc(id), clientDoc);
    batch.set(db.collection('apiKeyHashes').doc(hash), hashDoc);
    await batch.commit();
    keyCache.set(hash, { value: hashDoc, expiresAt: Date.now() + KEY_CACHE_TTL_MS });
    return res.status(201).json({ ...clientDoc, apiKey });
  } catch (err) {
    return res.status(500).json({ status: 500, error: 'Internal Error', message: err?.message || 'Failed to create key' });
  }
});

app.put('/admin/keys/:id', requireAuth, async (req, res) => {
  const { data, error } = validateKeyPayload(req.body, true);
  if (error) {
    return res.status(400).json({ status: 400, error: 'Bad Request', message: error });
  }
  const keyId = String(req.params.id);

  try {
    const keyRef = db.collection('apiKeys').doc(keyId);
    const keySnap = await keyRef.get();
    if (!keySnap.exists) {
      return res.status(404).json({ status: 404, error: 'Not Found', message: 'API key not found.' });
    }
    const existing = keySnap.data();
    if (existing.ownerId !== req.user.uid && !isAdmin(req.user)) {
      return res.status(403).json({ status: 403, error: 'Forbidden', message: 'You can only update your own keys.' });
    }

    const updatedClient = {
      id: existing.id,
      ownerId: existing.ownerId,
      name: data.name,
      priority: data.priority,
      capacity: data.capacity,
      refillRate: data.refillRate,
      enabled: data.enabled,
      createdAt: existing.createdAt,
    };

    const updatedHash = {
      id: existing.id,
      ownerId: existing.ownerId,
      name: data.name,
      priority: data.priority,
      capacity: data.capacity,
      refillRate: data.refillRate,
      enabled: data.enabled,
    };

    const hashQuery = await db.collection('apiKeyHashes').where('id', '==', keyId).limit(1).get();
    const batch = db.batch();
    batch.set(keyRef, updatedClient);
    hashQuery.docs.forEach((doc) => {
      batch.set(doc.ref, updatedHash);
      keyCache.set(doc.id, { value: updatedHash, expiresAt: Date.now() + KEY_CACHE_TTL_MS });
    });
    await batch.commit();
    return res.json(updatedClient);
  } catch (err) {
    return res.status(500).json({ status: 500, error: 'Internal Error', message: err?.message || 'Failed to update key' });
  }
});

app.delete('/admin/keys/:id', requireAuth, async (req, res) => {
  const keyId = String(req.params.id);
  try {
    const keyRef = db.collection('apiKeys').doc(keyId);
    const keySnap = await keyRef.get();
    if (!keySnap.exists) {
      return res.status(404).json({ status: 404, error: 'Not Found', message: 'API key not found.' });
    }
    const existing = keySnap.data();
    if (existing.ownerId !== req.user.uid && !isAdmin(req.user)) {
      return res.status(403).json({ status: 403, error: 'Forbidden', message: 'You can only revoke your own keys.' });
    }

    const hashQuery = await db.collection('apiKeyHashes').where('id', '==', keyId).get();
    const batch = db.batch();
    batch.delete(keyRef);
    batch.delete(db.collection('buckets').doc(keyId));
    hashQuery.docs.forEach((doc) => {
      batch.delete(doc.ref);
      keyCache.delete(doc.id);
    });
    await batch.commit();
    return res.status(204).end();
  } catch (err) {
    return res.status(500).json({ status: 500, error: 'Internal Error', message: err?.message || 'Failed to revoke key' });
  }
});

app.get('/admin/config/shedding', requireAuth, async (req, res) => {
  await refreshSheddingConfig(false);
  res.json({
    ...sheddingConfig,
    effectiveMaxInFlight: getEffectiveMaxInFlight(),
    degraded: avgLatencyMs > sheddingConfig.latencyThresholdMs,
    canEdit: isAdmin(req.user),
  });
});

app.put('/admin/config/shedding', requireAuth, async (req, res) => {
  if (!isAdmin(req.user)) {
    return res.status(403).json({
      status: 403,
      error: 'Forbidden',
      message: 'Only the gateway admin can update global load shedding limits.',
    });
  }
  const maxInFlight = Number(req.body?.maxInFlight);
  const latencyThresholdMs = Number(req.body?.latencyThresholdMs);
  if (!Number.isInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > 100_000) {
    return res.status(400).json({ status: 400, error: 'Bad Request', message: 'maxInFlight must be an integer >= 1.' });
  }
  if (!Number.isFinite(latencyThresholdMs) || latencyThresholdMs < 50 || latencyThresholdMs > 60_000) {
    return res.status(400).json({ status: 400, error: 'Bad Request', message: 'latencyThresholdMs must be >= 50.' });
  }
  const next = { maxInFlight, latencyThresholdMs: Math.round(latencyThresholdMs) };
  try {
    await db.collection('config').doc('shedding').set(next);
    sheddingConfig = next;
    sheddingConfigLoadedAt = Date.now();
    return res.json({
      ...sheddingConfig,
      effectiveMaxInFlight: getEffectiveMaxInFlight(),
      degraded: avgLatencyMs > sheddingConfig.latencyThresholdMs,
      canEdit: true,
    });
  } catch (err) {
    return res.status(500).json({ status: 500, error: 'Internal Error', message: err?.message || 'Failed to save config' });
  }
});

// Serve built React SPA
const distDir = path.join(__dirname, 'dist');
app.use(express.static(distDir));
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
app.listen(port, host, () => {
  console.log(`API Gateway v1 listening on http://localhost:${port}`);
});
