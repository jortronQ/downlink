// The locked Transformers RawAudio encoder emits a 44-byte mono float32 WAV.
export function inspectWaveform(wav) {
  const view = new DataView(wav);
  if (
    view.byteLength <= 44 ||
    view.getUint32(0) !== 0x52494646 || // RIFF
    view.getUint32(8) !== 0x57415645 || // WAVE
    view.getUint32(12) !== 0x666d7420 || // fmt
    view.getUint32(16, true) !== 16 ||
    view.getUint16(20, true) !== 3 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint16(34, true) !== 32 ||
    view.getUint32(36) !== 0x64617461 || // data
    view.getUint32(40, true) !== view.byteLength - 44 ||
    (view.byteLength - 44) % 4 !== 0 ||
    view.getUint32(24, true) === 0
  ) {
    return { failure: 'unexpected-wav-format' };
  }

  const sampleRate = view.getUint32(24, true);
  const samples = (view.byteLength - 44) / 4;
  let nonFinite = 0;
  let outOfRange = 0;
  let atFullScale = 0;
  let peak = 0;
  let power = 0;
  let quietSamples = 0;
  let quietRun = 0;
  let longestQuietRun = 0;

  for (let offset = 44; offset < view.byteLength; offset += 4) {
    const magnitude = Math.abs(view.getFloat32(offset, true));
    if (!Number.isFinite(magnitude)) {
      nonFinite++;
      quietRun = 0;
      continue;
    }
    if (magnitude > 1) outOfRange++;
    if (magnitude >= 0.999 && magnitude <= 1) atFullScale++;
    peak = Math.max(peak, magnitude);
    power += magnitude * magnitude;
    if (magnitude < 0.001) {
      quietSamples++;
      quietRun++;
      longestQuietRun = Math.max(longestQuietRun, quietRun);
    } else {
      quietRun = 0;
    }
  }

  return {
    samples,
    sampleRate,
    nonFinite,
    outOfRange,
    atFullScale,
    peak,
    rms: nonFinite < samples ? Math.sqrt(power / (samples - nonFinite)) : null,
    quietSamples,
    longestQuietSeconds: longestQuietRun / sampleRate,
  };
}
