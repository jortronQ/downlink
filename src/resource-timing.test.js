import { afterEach, expect, it, vi } from 'vitest';
import { resourceDelivery } from './resource-timing.js';

const url = 'https://example.org/model.onnx';

afterEach(() => vi.unstubAllGlobals());

it.each([
  [{ transferSize: 0, encodedBodySize: 0 }, 'delivery source unknown'],
  [
    { transferSize: 0, encodedBodySize: 512 },
    'browser cache delivery observed',
  ],
  [{ deliveryType: 'cache' }, 'browser cache delivery observed'],
  [{ transferSize: 300, encodedBodySize: 512 }, 'network activity observed'],
])(
  'reports only the delivery evidence exposed by Resource Timing',
  (fields, label) => {
    vi.stubGlobal('performance', {
      getEntriesByName: () => [{ startTime: 10, duration: 200, ...fields }],
    });
    expect(resourceDelivery(url, 10)).toBe(label + ' (0.2 s request time)');
    expect(resourceDelivery(url, 20)).toBe('no resource timing available');
  },
);
