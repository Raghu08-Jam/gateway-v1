import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const okCount = new Counter('status_200');
const limitedCount = new Counter('status_429');
const otherCount = new Counter('status_other');

const BASE_URL = __ENV.BASE_URL || 'http://localhost';
const API_KEY = __ENV.API_KEY;

if (!API_KEY) {
  throw new Error('Set API_KEY env var (e.g. capacity=10, refillRate=1).');
}

export const options = {
  scenarios: {
    burst_then_refill: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 1,
      maxDuration: '30s',
    },
  },
};

export default function () {
  const headers = { 'X-API-Key': API_KEY };

  // Phase 1: send 30 quick requests against a capacity=10, refill=1/s bucket
  for (let i = 0; i < 30; i++) {
    const res = http.get(`${BASE_URL}/api/demo/fast`, { headers });
    if (res.status === 200) okCount.add(1);
    else if (res.status === 429) limitedCount.add(1);
    else otherCount.add(1);
    check(res, {
      'status is 200 or 429': (r) => r.status === 200 || r.status === 429,
    });
  }

  // Phase 2: wait 5 seconds for ~5 tokens to refill and retry 10 requests
  sleep(5);
  for (let i = 0; i < 10; i++) {
    const res = http.get(`${BASE_URL}/api/demo/fast`, { headers });
    if (res.status === 200) okCount.add(1);
    else if (res.status === 429) limitedCount.add(1);
    else otherCount.add(1);
  }
}
