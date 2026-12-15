export const compatibility = 'compatibility';
export const accelerated = 'accelerated';
const preferenceKey = 'downlink-inference-preference-v1';
const attemptKey = 'downlink-acceleration-attempt-v1';

export function readInferencePreference(getStorage) {
  try {
    const storage = getStorage();
    return {
      preference:
        storage.getItem(preferenceKey) === accelerated
          ? accelerated
          : compatibility,
      interruptedMarker: storage.getItem(attemptKey),
      available: true,
    };
  } catch {
    return {
      preference: compatibility,
      interruptedMarker: null,
      available: false,
    };
  }
}

export function saveInferencePreference(getStorage, value) {
  try {
    getStorage().setItem(
      preferenceKey,
      value === accelerated ? accelerated : compatibility,
    );
    return true;
  } catch {
    return false;
  }
}

// Hold the origin lock while a marker exists for this request. An unlocked
// marker can only be replaced if it is the one the user acknowledged.
export function reserveAcceleration(
  getStorage,
  locks,
  id,
  approvedInterruption,
  stillRequested = () => true,
) {
  return new Promise((resolve) => {
    async function reserve() {
      try {
        await locks.request(attemptKey, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            resolve({ failure: 'busy' });
            return;
          }
          if (!stillRequested()) {
            resolve({ failure: 'cancelled' });
            return;
          }
          const storage = getStorage();
          const interruptedMarker = storage.getItem(attemptKey);
          if (
            interruptedMarker !== null &&
            interruptedMarker !== approvedInterruption
          ) {
            resolve({ failure: 'interrupted', interruptedMarker });
            return;
          }
          const marker = JSON.stringify({
            version: 1,
            id,
            startedAt: new Date().toISOString(),
          });
          storage.setItem(attemptKey, marker);
          await new Promise((releaseLock) => {
            resolve({
              release() {
                try {
                  if (storage.getItem(attemptKey) === marker)
                    storage.removeItem(attemptKey);
                } finally {
                  releaseLock();
                }
              },
            });
          });
        });
      } catch {
        resolve({ failure: 'storage' });
      }
    }
    void reserve();
  });
}
