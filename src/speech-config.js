export const speechModel = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const fp32Revision = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
export const fp32Weights = 'onnx/model.onnx';

export function supportedAccelerationHost(browser) {
  // Positive desktop signals only: iPad desktop mode and unknown clients fail closed.
  return (
    browser.userAgentData?.platform === 'macOS' &&
    browser.userAgentData.mobile === false &&
    browser.maxTouchPoints === 0 &&
    Boolean(browser.gpu?.requestAdapter && browser.locks?.request)
  );
}

export function supportedAccelerationAdapter(adapter) {
  // Screen the measured Apple Metal 3 profile, not merely the presence of WebGPU.
  return (
    adapter?.info?.vendor === 'apple' &&
    adapter.info.architecture === 'metal-3' &&
    adapter.info.isFallbackAdapter === false &&
    adapter.limits.maxBufferSize >= 4_000_000_000 &&
    adapter.limits.maxStorageBufferBindingSize >= 4_000_000_000
  );
}
