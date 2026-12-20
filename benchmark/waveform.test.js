import { describe, expect, it } from 'vitest';
import { inspectWaveform } from './waveform.js';

function wav(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 4);
  const view = new DataView(buffer);
  view.setUint32(0, 0x52494646);
  view.setUint32(8, 0x57415645);
  view.setUint32(12, 0x666d7420);
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true);
  view.setUint16(34, 32, true);
  view.setUint32(36, 0x64617461);
  view.setUint32(40, samples.length * 4, true);
  samples.forEach((sample, index) =>
    view.setFloat32(44 + index * 4, sample, true),
  );
  return buffer;
}

describe('benchmark waveform inspection', () => {
  it('detects non-finite and unbounded samples without clipping them first', () => {
    expect(inspectWaveform(wav([0, 0, 1, -2, 0.5, NaN, Infinity]))).toEqual({
      samples: 7,
      sampleRate: 24000,
      nonFinite: 2,
      outOfRange: 1,
      atFullScale: 1,
      peak: 2,
      rms: Math.sqrt(5.25 / 5),
      quietSamples: 2,
      longestQuietSeconds: 2 / 24000,
    });
  });

  it('distinguishes silence from an invalid WAV', () => {
    expect(inspectWaveform(wav([0, 0, 0]))).toMatchObject({
      peak: 0,
      rms: 0,
      quietSamples: 3,
    });
    expect(inspectWaveform(new ArrayBuffer(50))).toEqual({
      failure: 'unexpected-wav-format',
    });
  });
});
