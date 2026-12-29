import http from 'k6/http';
import { check, sleep } from 'k6';

const baseUrl = (__ENV.BASE_URL || '').replace(/\/$/, '');

if (!baseUrl) {
  throw new Error('Set BASE_URL to the Vigilia public HTTPS origin.');
}

export const options = {
  vus: 1,
  iterations: 5,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<2000'],
  },
};

export default function () {
  const response = http.get(`${baseUrl}/`, { tags: { name: 'frontend-home' } });
  check(response, {
    'frontend responds with HTTP 200': (res) => res.status === 200,
  });
  sleep(1);
}
