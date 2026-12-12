import { describe, expect, it, vi } from 'vitest';
import { defaultNarrator, narrators } from '../src/narrators.js';
import { fixtures } from './fixtures.js';
import { createBenchmarkRunner, exportReport, summarise } from './runner.js';

const options = {
  fixture: fixtures[0],
  narrator: defaultNarrator,
  repetitions: 3,
  freshWorker: true,
};

function harness({ fail, prepareAudio, timeoutMs } = {}) {
  const workers = [];
  const steps = [];
  let time = 0;
  const runner = createBenchmarkRunner({
    timeoutMs,
    now: () => time,
    prepareAudio:
      prepareAudio ??
      (async () => {
        steps.push('playable');
        time += 10;
      }),
    createWorker() {
      const worker = new EventTarget();
      const emit = (data) =>
        worker.dispatchEvent(new MessageEvent('message', { data }));
      let used = false;
      worker.terminate = vi.fn();
      worker.postMessage = vi.fn(() => {
        steps.push('request');
        if (!used) {
          emit({ type: 'loading' });
          emit({
            type: 'diagnostic',
            message: 'Model Cache Storage (before preparation): present',
          });
          emit({
            type: 'diagnostic',
            message: 'Model preparation total: 0.3 s',
          });
          emit({ type: 'model-ready' });
          time += 300;
        } else {
          emit({ type: 'model-reused' });
        }
        used = true;
        emit({ type: 'generating' });
        time += 2000;
        if (fail === 'hang') return;
        if (fail === 'input-too-long') {
          emit({
            type: 'input-rejected',
            inputTokens: { tokenCount: 531, tokenLimit: 512 },
          });
          return;
        }
        emit({
          type: 'input-accepted',
          inputTokens: { tokenCount: 100, tokenLimit: 512 },
        });
        if (fail) emit({ type: 'failed', stage: fail });
        else
          emit({
            type: 'complete',
            elapsed: 2,
            seconds: 4,
            wav: new ArrayBuffer(44),
          });
      });
      workers.push(worker);
      queueMicrotask(() => {
        time += 20;
        emit({ type: 'worker-ready', wasm: true, simd: true, webgpu: false });
      });
      return worker;
    },
  });
  return { runner, steps, workers };
}

describe('benchmark results', () => {
  it('keeps fixed public fixtures within the production limit', () => {
    expect(fixtures.map(({ characters }) => characters)).toEqual([
      102, 342, 248,
    ]);
    expect(fixtures[2].text).toMatch(/The last word is lighthouse\.$/);
  });

  it('calculates median, bounds and sample counts without counting missing or incomplete metrics', () => {
    const stats = summarise([
      { status: 'completed', generationMs: 900, modelPreparationMs: 0 },
      { status: 'completed', generationMs: 200 },
      { status: 'completed', generationMs: 500 },
      { status: 'completed', generationMs: 300 },
      { status: 'failed', generationMs: 100 },
      { status: 'incomplete', generationMs: 2000 },
    ]);
    expect(stats).toMatchObject({ completed: 4, failed: 1, incomplete: 1 });
    expect(stats.metrics.generationMs).toEqual({
      samples: 4,
      min: 200,
      median: 400,
      max: 900,
    });
    expect(stats.metrics.modelPreparationMs).toEqual({
      samples: 1,
      min: 0,
      median: 0,
      max: 0,
    });
    expect(stats.metrics.realTimeFactor).toEqual({
      samples: 0,
      min: null,
      median: null,
      max: null,
    });
  });

  it('exports the fixtures, individual runs, grouped statistics and owner notes as JSON', async () => {
    const { runner } = harness();
    const batch = await runner.run(options);
    const owner = { device: 'iPhone', observations: 'Ending audible' };
    const decoded = JSON.parse(exportReport(batch, { owner }));
    expect(decoded).toMatchObject({
      schemaVersion: 1,
      fixture: options.fixture,
      narrator: options.narrator,
      owner,
      summary: {
        completed: 3,
        freshWorker: { completed: 1 },
        liveWorker: { completed: 2 },
      },
    });
    expect(decoded.runs).toEqual(batch.runs);
    expect(exportReport(batch, { owner })).not.toContain('wav');
  });
});

describe('benchmark runner', () => {
  it.each(narrators)('submits and exports using $label', async (narrator) => {
    const { runner, workers } = harness();
    const batch = await runner.run({ ...options, repetitions: 1, narrator });
    expect(workers[0].postMessage).toHaveBeenCalledWith({
      text: options.fixture.text,
      voice: narrator.id,
    });
    expect(JSON.parse(exportReport(batch, {})).narrator).toEqual(narrator);
  });

  it('runs sequentially through audio readiness, rejects a second batch and optionally reuses a worker', async () => {
    const { runner, steps, workers } = harness();
    const pending = runner.run(options);
    await expect(runner.run(options)).rejects.toThrow('already running');
    const { runs } = await pending;
    expect(steps).toEqual([
      'request',
      'playable',
      'request',
      'playable',
      'request',
      'playable',
    ]);
    expect(workers).toHaveLength(1);
    expect(workers[0].postMessage).toHaveBeenCalledWith({
      text: options.fixture.text,
      voice: options.narrator.id,
    });
    expect(runs[0]).toMatchObject({
      worker: 'fresh',
      model: 'prepared',
      workerStartupMs: 20,
      modelPreparationMs: 300,
      generationMs: 2000,
      audioSeconds: 4,
      realTimeFactor: 0.5,
      submitToPlayableMs: 2330,
      diagnostics: expect.arrayContaining([
        'Model Cache Storage (before preparation): present',
      ]),
    });
    expect(runs[1]).toMatchObject({
      worker: 'live',
      model: 'reused',
      submitToPlayableMs: 2010,
    });
    expect(runs[1]).not.toHaveProperty('modelPreparationMs');

    const reuse = await runner.run({
      ...options,
      repetitions: 1,
      freshWorker: false,
    });
    expect(reuse.runs[0]).toMatchObject({ worker: 'live', model: 'reused' });
    expect(workers).toHaveLength(1);

    await runner.run({ ...options, repetitions: 1 });
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(workers).toHaveLength(2);
  });

  it('records worker failures and unstarted runs, discarding the failed worker', async () => {
    const { runner, workers } = harness({ fail: 'first-voice-generation' });
    const { runs } = await runner.run(options);
    expect(runs.map(({ status, failure }) => [status, failure])).toEqual([
      ['failed', 'first-voice-generation'],
      ['incomplete', 'batch-stopped'],
      ['incomplete', 'batch-stopped'],
    ]);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    await runner.run({ ...options, repetitions: 1, freshWorker: false });
    expect(workers).toHaveLength(2);
  });

  it('exports validation rejection separately from inference failure and keeps the worker', async () => {
    const { runner, workers } = harness({ fail: 'input-too-long' });
    const batch = await runner.run({ ...options, fixture: fixtures[2] });
    const { runs, summary } = JSON.parse(exportReport(batch, {}));
    expect(runs[0]).toMatchObject({
      status: 'failed',
      stage: 'input-validation',
      failure: 'input-too-long',
      inputTokens: { tokenCount: 531, tokenLimit: 512 },
    });
    expect(runs[0]).not.toHaveProperty('generationMs');
    expect(summary).toMatchObject({ completed: 0, failed: 1, incomplete: 2 });
    expect(workers[0].terminate).not.toHaveBeenCalled();
  });

  it('keeps synthesis timings when audio never becomes playable', async () => {
    const { runner, workers } = harness({
      prepareAudio: async () => 'audio-readiness-timeout',
    });
    const { runs } = await runner.run(options);
    expect(runs[0]).toMatchObject({
      status: 'incomplete',
      stage: 'audio-readiness',
      generationMs: 2000,
      failure: 'audio-readiness-timeout',
    });
    expect(runs[0]).not.toHaveProperty('submitToPlayableMs');
    expect(workers[0].terminate).toHaveBeenCalledOnce();
  });

  it('stops a hung inference and counts pending repetitions as incomplete', async () => {
    const { runner, workers } = harness({ fail: 'hang' });
    const pending = runner.run(options);
    await Promise.resolve();
    runner.stop();
    const { runs } = await pending;
    expect(runs[0]).toMatchObject({
      status: 'incomplete',
      stage: 'generation',
      failure: 'stopped-by-owner',
    });
    expect(
      runs
        .slice(1)
        .every(
          ({ status, stage }) =>
            status === 'incomplete' && stage === 'not-started',
        ),
    ).toBe(true);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
  });

  it('allows a timed-out batch to finish even when the worker never responds', async () => {
    const { runner, workers } = harness({ fail: 'hang', timeoutMs: 1 });
    const { runs } = await runner.run({ ...options, repetitions: 1 });
    expect(runs[0]).toMatchObject({
      status: 'incomplete',
      failure: 'run-timeout',
    });
    expect(workers[0].terminate).toHaveBeenCalledOnce();
  });
});
