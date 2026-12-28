// Start the receiver in "recover" mode first: it fails for 30 s, then succeeds.
import publish from './ingestion.js';

export const options = {
  scenarios: {
    storm: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 5),
      timeUnit: '1s',
      duration: __ENV.DURATION || '60s',
      preAllocatedVUs: 20,
      maxVUs: 200,
    },
  },
};

export default publish;
