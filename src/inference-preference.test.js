import { expect, it } from 'vitest';
import {
  readInferencePreference,
  reserveAcceleration,
  saveInferencePreference,
} from './inference-preference.js';
import {
  supportedAccelerationAdapter,
  supportedAccelerationHost,
} from './speech-config.js';

const preference = 'downlink-inference-preference-v1';
const attempt = 'downlink-acceleration-attempt-v1';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

it('defaults to compatibility, persists only validated values and fails closed on storage denial', async () => {
  const storage = memoryStorage();
  const getStorage = () => storage;
  expect(readInferencePreference(getStorage).preference).toBe('compatibility');
  expect(saveInferencePreference(getStorage, 'accelerated')).toBe(true);
  expect(storage.getItem(preference)).toBe('accelerated');
  saveInferencePreference(getStorage, 'unknown');
  expect(readInferencePreference(getStorage).preference).toBe('compatibility');
  const denied = () => {
    throw Error('blocked');
  };
  expect(readInferencePreference(denied)).toMatchObject({
    available: false,
    preference: 'compatibility',
  });
  expect(saveInferencePreference(denied, 'accelerated')).toBe(false);
  expect(
    await reserveAcceleration(
      denied,
      { request: async (_key, _opts, run) => run({}) },
      'blocked',
      null,
    ),
  ).toEqual({ failure: 'storage' });
});

it('does not replace active or unresolved markers without the lock and explicit recovery', async () => {
  const storage = memoryStorage();
  const getStorage = () => storage;
  let locked = false;
  const locks = {
    async request(_key, _options, run) {
      if (locked) return run(null);
      locked = true;
      try {
        await run({});
      } finally {
        locked = false;
      }
    },
  };
  const oldMarker = '{"version":1,"id":"old"}';
  storage.setItem(attempt, oldMarker);
  expect(await reserveAcceleration(getStorage, locks, 'new', null)).toEqual({
    failure: 'interrupted',
    interruptedMarker: oldMarker,
  });
  const owner = await reserveAcceleration(
    getStorage,
    locks,
    'owner',
    oldMarker,
  );
  expect(JSON.parse(storage.getItem(attempt)).id).toBe('owner');
  expect(
    await reserveAcceleration(getStorage, locks, 'other', oldMarker),
  ).toEqual({
    failure: 'busy',
  });
  storage.setItem(attempt, '{"version":1,"id":"other"}');
  owner.release();
  expect(JSON.parse(storage.getItem(attempt)).id).toBe('other');
});

it('rejects ambiguous, mobile and API-only hosts and unsupported adapters', () => {
  const desktop = {
    userAgentData: { platform: 'macOS', mobile: false },
    maxTouchPoints: 0,
    gpu: { requestAdapter() {} },
    locks: { request() {} },
  };
  expect(supportedAccelerationHost(desktop)).toBe(true);
  expect(
    supportedAccelerationHost({ ...desktop, userAgentData: undefined }),
  ).toBe(false);
  expect(supportedAccelerationHost({ ...desktop, maxTouchPoints: 5 })).toBe(
    false,
  );
  expect(
    supportedAccelerationHost({
      ...desktop,
      userAgentData: { platform: 'iOS', mobile: false },
    }),
  ).toBe(false);
  expect(
    supportedAccelerationHost({
      ...desktop,
      userAgentData: { platform: 'macOS', mobile: true },
    }),
  ).toBe(false);
  const adapter = {
    info: {
      vendor: 'apple',
      architecture: 'metal-3',
      isFallbackAdapter: false,
    },
    limits: {
      maxBufferSize: 4294967292,
      maxStorageBufferBindingSize: 4294967292,
    },
  };
  expect(supportedAccelerationAdapter(adapter)).toBe(true);
  expect(
    supportedAccelerationAdapter({
      ...adapter,
      info: { ...adapter.info, isFallbackAdapter: true },
    }),
  ).toBe(false);
  expect(
    supportedAccelerationAdapter({
      ...adapter,
      limits: {
        maxBufferSize: 715827880,
        maxStorageBufferBindingSize: 715827880,
      },
    }),
  ).toBe(false);
});
