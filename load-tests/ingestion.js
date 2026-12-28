import http from 'k6/http';
import { check } from 'k6';

export const options = {
  scenarios: {
    publish: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 5),
      timeUnit: '1s',
      duration: __ENV.DURATION || '30s',
      preAllocatedVUs: 20,
      maxVUs: 200,
    },
  },
};

export default function () {
  const res = http.post(
    `${__ENV.BASE_URL || 'http://localhost:3000'}/api/v1/events`,
    JSON.stringify({ type: 'load.test', data: { n: __ITER } }),
    {
      headers: {
        Authorization: `Bearer ${__ENV.API_KEY}`,
        'Idempotency-Key': `${Date.now()}-${__VU}-${__ITER}`,
        'Content-Type': 'application/json',
      },
    },
  );
  check(res, { 'accepted (202)': (r) => r.status === 202 });
}
