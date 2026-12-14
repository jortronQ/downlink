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
      interrupted: storage.getItem(attemptKey) !== null,
      available: true,
    };
  } catch {
    return { preference: compatibility, interrupted: false, available: false };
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
// marker can only be replaced after an explicit opt-in following recovery.
export function reserveAcceleration(getStorage, locks, id, allowRecovery) {
  return new Promise((resolve) => {
    async function reserve() {
      try {
        await locks.request(attemptKey, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            resolve({ failure: 'busy' });
            return;
          }
          const storage = getStorage();
          if (storage.getItem(attemptKey) !== null && !allowRecovery) {
            resolve({ failure: 'interrupted' });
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
