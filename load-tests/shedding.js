import http from 'k6/http';
import { Counter } from 'k6/metrics';

const low200 = new Counter('low_200');
const low503 = new Counter('low_503');
const high200 = new Counter('high_200');
const high503 = new Counter('high_503');
const other = new Counter('other_status');

const BASE_URL = __ENV.BASE_URL || 'http://localhost';
const LOW_KEY = __ENV.LOW_KEY;
const HIGH_KEY = __ENV.HIGH_KEY;
const DELAY_MS = __ENV.DELAY_MS || '800';

if (!LOW_KEY || !HIGH_KEY) {
  throw new Error('Set LOW_KEY and HIGH_KEY env vars (use large bucket capacity so rate limiting does not hide shedding).');
}

export const options = {
  scenarios: {
    low_priority: {
      executor: 'constant-vus',
      vus: 15,
      duration: '20s',
      exec: 'runLow',
    },
    high_priority: {
      executor: 'constant-vus',
      vus: 15,
      duration: '20s',
      exec: 'runHigh',
    },
  },
};

export function runLow() {
  const res = http.get(`${BASE_URL}/api/demo/slow?delayMs=${DELAY_MS}`, {
    headers: { 'X-API-Key': LOW_KEY },
  });
  if (res.status === 200) low200.add(1);
  else if (res.status === 503) low503.add(1);
  else other.add(1);
}

export function runHigh() {
  const res = http.get(`${BASE_URL}/api/demo/slow?delayMs=${DELAY_MS}`, {
    headers: { 'X-API-Key': HIGH_KEY },
  });
  if (res.status === 200) high200.add(1);
  else if (res.status === 503) high503.add(1);
  else other.add(1);
}
