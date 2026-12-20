import { probeContext } from './capabilities.js';

probeContext().then(
  (result) => self.postMessage(result),
  () => self.postMessage({ failure: 'worker-probe' }),
);
