// These validation modules match the SIMD and atomic instruction checks in the
// locked ONNX Runtime. Shared memory must also be usable in this browser context.
const simdModule = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 30, 1, 28, 0,
  65, 0, 253, 15, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253,
  186, 1, 26, 11,
]);
const atomicModule = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1, 1,
  10, 11, 1, 9, 0, 65, 0, 254, 16, 2, 0, 26, 11,
]);

function wasmCapabilities() {
  const wasm = globalThis.WebAssembly;
  const simd = wasm?.validate(simdModule) ?? false;
  const atomicsValidated = wasm?.validate(atomicModule) ?? false;
  const sharedArrayBuffer = typeof globalThis.SharedArrayBuffer === 'function';
  let sharedMemoryPostable = false;

  if (atomicsValidated && sharedArrayBuffer) {
    const channel = new globalThis.MessageChannel();
    try {
      const memory = new wasm.Memory({ initial: 1, maximum: 1, shared: true });
      channel.port1.postMessage(memory.buffer);
      sharedMemoryPostable = true;
    } catch {
      // Exposing the constructor does not guarantee usable shared memory.
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
  }
  return {
    exposed: !!wasm,
    simd,
    atomicsValidated,
    sharedArrayBuffer,
    sharedMemoryPostable,
  };
}

const limitNames = [
  'maxBufferSize',
  'maxStorageBufferBindingSize',
  'maxStorageBuffersPerShaderStage',
  'maxComputeInvocationsPerWorkgroup',
  'maxComputeWorkgroupStorageSize',
  'maxComputeWorkgroupsPerDimension',
];

function limits(capability) {
  return Object.fromEntries(
    limitNames.map((name) => [name, capability.limits[name] ?? null]),
  );
}

async function bounded(promise, disposeLateResult) {
  let timer;
  let timedOut = false;
  try {
    return await Promise.race([
      promise.then((value) => {
        if (timedOut) disposeLateResult?.(value);
        return value;
      }),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error('timeout'));
        }, 4000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function probeGpu(gpu) {
  const result = {
    exposed: !!gpu,
    adapter: null,
    device: null,
    computeVerified: null,
  };
  if (!gpu) return result;
  let stage = 'adapter';
  let device;
  let storage;
  let readback;
  try {
    const adapter = await bounded(gpu.requestAdapter());
    if (!adapter) return { ...result, adapter: false };
    const shaderF16 = adapter.features.has('shader-f16');
    result.adapter = {
      shaderF16,
      fallback: adapter.info?.isFallbackAdapter ?? null,
      limits: limits(adapter),
    };

    stage = 'device';
    device = await bounded(
      adapter.requestDevice(
        shaderF16 ? { requiredFeatures: ['shader-f16'] } : {},
      ),
      (lateDevice) => lateDevice.destroy(),
    );
    result.device = {
      shaderF16: device.features.has('shader-f16'),
      limits: limits(device),
    };

    stage = 'compute';
    const { STORAGE, COPY_SRC, COPY_DST, MAP_READ } = globalThis.GPUBufferUsage;
    storage = device.createBuffer({ size: 4, usage: STORAGE | COPY_SRC });
    readback = device.createBuffer({ size: 4, usage: MAP_READ | COPY_DST });
    const pipeline = await bounded(
      device.createComputePipelineAsync({
        layout: 'auto',
        compute: {
          module: device.createShaderModule({
            code: '@group(0) @binding(0) var<storage, read_write> output: array<u32>; @compute @workgroup_size(1) fn main() { output[0] = 42u; }',
          }),
          entryPoint: 'main',
        },
      }),
    );
    const binding = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: storage } }],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, binding);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(storage, 0, readback, 0, 4);
    device.queue.submit([encoder.finish()]);
    await bounded(readback.mapAsync(globalThis.GPUMapMode.READ));
    result.computeVerified =
      new Uint32Array(readback.getMappedRange())[0] === 42;
    readback.unmap();
  } catch (error) {
    result.failure = {
      stage,
      kind: error.message === 'timeout' ? 'timeout' : 'rejected',
    };
  } finally {
    readback?.destroy();
    storage?.destroy();
    device?.destroy();
  }
  return result;
}

export async function probeContext() {
  return {
    secureContext: globalThis.isSecureContext,
    crossOriginIsolated: globalThis.crossOriginIsolated,
    wasm: wasmCapabilities(),
    webGpu: await probeGpu(globalThis.navigator.gpu),
  };
}
