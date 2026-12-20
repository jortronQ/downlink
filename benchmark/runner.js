const metrics = [
  'workerStartupMs',
  'modelPreparationMs',
  'generationMs',
  'audioSeconds',
  'realTimeFactor',
  'submitToPlayableMs',
];

export function summarise(runs) {
  const completed = runs.filter((run) => run.status === 'completed');
  return {
    completed: completed.length,
    failed: runs.filter((run) => run.status === 'failed').length,
    incomplete: runs.filter((run) => run.status === 'incomplete').length,
    metrics: Object.fromEntries(
      metrics.map((name) => {
        const values = completed
          .map((run) => run[name])
          .filter(Number.isFinite)
          .sort((left, right) => left - right);
        const middle = Math.floor(values.length / 2);
        return [
          name,
          {
            samples: values.length,
            min: values[0] ?? null,
            median: values.length
              ? (values[middle] + values[Math.floor((values.length - 1) / 2)]) /
                2
              : null,
            max: values.at(-1) ?? null,
          },
        ];
      }),
    ),
  };
}

export function exportReport(batch, details) {
  const { runs } = batch;
  return JSON.stringify(
    {
      schemaVersion: 1,
      ...batch,
      ...details,
      summary: {
        ...summarise(runs),
        freshWorker: summarise(runs.filter((run) => run.worker === 'fresh')),
        liveWorker: summarise(runs.filter((run) => run.worker === 'live')),
      },
    },
    null,
    2,
  );
}

function requestAudio(worker, run, request, signal, onReady) {
  return new Promise((resolve) => {
    const listeners = new AbortController();
    const listen = { signal: listeners.signal };
    function finish(result) {
      listeners.abort();
      resolve(result);
    }
    function send() {
      run.stage = 'worker-request';
      try {
        worker.postMessage(request);
      } catch {
        finish({ failure: 'worker-send' });
      }
    }
    signal.addEventListener('abort', () => finish({}), listen);
    worker.addEventListener(
      'error',
      () => finish({ failure: 'worker-error' }),
      listen,
    );
    worker.addEventListener(
      'messageerror',
      () => finish({ failure: 'worker-message-error' }),
      listen,
    );
    worker.addEventListener(
      'message',
      ({ data }) => {
        switch (data.type) {
          case 'worker-ready':
            onReady();
            run.workerCapabilities = {
              wasm: data.wasm,
              simd: data.simd,
              webGpuExposed: data.webgpu,
            };
            send();
            break;
          case 'diagnostic': {
            run.diagnostics.push(data.message);
            // Keep the worker protocol unchanged; its preparation diagnostic is rounded to 0.1 s.
            const preparation = /^Model preparation total: (\d+\.\d) s$/.exec(
              data.message,
            );
            if (preparation)
              run.modelPreparationMs = Math.round(
                Number(preparation[1]) * 1000,
              );
            break;
          }
          case 'loading':
            run.stage = 'model-preparation';
            break;
          case 'model-ready':
          case 'model-reused':
            run.model = data.type === 'model-ready' ? 'prepared' : 'reused';
            run.backendEvidence = {
              event: data.type,
              source:
                data.source ??
                'Production worker configured for q8 WASM; no operator-level trace',
            };
            break;
          case 'gpu-kernel':
            run.backendEvidence.gpuKernel = {
              kernelType: data.kernelType,
              programName: data.programName,
            };
            break;
          case 'generating':
            run.stage = 'generation';
            break;
          case 'input-accepted':
            run.inputTokens = data.inputTokens;
            break;
          case 'input-rejected':
            run.stage = 'input-validation';
            run.inputTokens = data.inputTokens;
            finish({ failure: 'input-too-long' });
            break;
          case 'failed':
            finish({ failure: data.stage });
            break;
          case 'complete':
            finish({ data });
            break;
        }
      },
      listen,
    );
    if (run.worker === 'live') send();
  });
}

export function createBenchmarkRunner({
  createWorker,
  prepareAudio,
  inspectWaveform = () => undefined,
  now = () => performance.now(),
  workerDelivery = () => undefined,
  timeoutMs = 300_000,
}) {
  let worker;
  let active;

  function resetWorker() {
    worker?.terminate();
    worker = undefined;
  }

  async function runOne(index, request, batchSignal, onRun) {
    const startedAt = now();
    const run = {
      index,
      worker: worker ? 'live' : 'fresh',
      model: 'unknown',
      stage: worker ? 'worker-request' : 'worker-startup',
      diagnostics: [],
    };
    const controller = new AbortController();
    const signal = controller.signal;
    const stop = () => controller.abort(batchSignal.reason);
    batchSignal.addEventListener('abort', stop, { once: true });
    const timeout = setTimeout(
      () => controller.abort('run-timeout'),
      timeoutMs,
    );
    try {
      worker ??= createWorker();
      const { data, failure } = await requestAudio(
        worker,
        run,
        request,
        signal,
        () => {
          run.workerStartupMs = now() - startedAt;
          run.workerScriptDelivery = workerDelivery(startedAt);
        },
      );
      if (!signal.aborted && failure) {
        run.failure = failure;
      } else if (!signal.aborted) {
        if (
          !Number.isFinite(data.elapsed) ||
          data.elapsed < 0 ||
          !Number.isFinite(data.seconds) ||
          data.seconds <= 0
        ) {
          run.failure = 'invalid-synthesis-metrics';
        } else {
          run.generationMs = data.elapsed * 1000;
          run.audioSeconds = data.seconds;
          run.realTimeFactor = data.elapsed / data.seconds;
          run.stage = 'audio-readiness';
          const audioFailure = await prepareAudio(data.wav, signal);
          if (!signal.aborted && !audioFailure) {
            run.submitToPlayableMs = now() - startedAt;
            run.status = 'completed';
            run.stage = 'playable';
            run.waveform = inspectWaveform(data.wav);
          } else if (audioFailure) {
            run.failure = audioFailure;
          }
        }
      }
    } catch {
      run.failure =
        run.stage === 'audio-readiness' ? 'audio-setup' : 'worker-start';
    } finally {
      clearTimeout(timeout);
      batchSignal.removeEventListener('abort', stop);
    }

    if (!run.status) {
      run.status =
        signal.aborted || run.failure === 'audio-readiness-timeout'
          ? 'incomplete'
          : 'failed';
      if (signal.aborted) run.failure = signal.reason;
      if (run.failure !== 'input-too-long') resetWorker();
    }
    onRun(run);
    return run;
  }

  return {
    async run({
      fixture,
      narrator,
      repetitions,
      freshWorker,
      onRun = () => {},
    }) {
      if (active) throw new Error('A benchmark batch is already running.');
      if (![1, 3, 5].includes(repetitions))
        throw new Error('Invalid repetition count.');
      const controller = new AbortController();
      active = controller;
      try {
        if (freshWorker) resetWorker();
        const runs = [];
        const request = { text: fixture.text, voice: narrator.id };
        for (let index = 1; index <= repetitions; index++) {
          if (
            controller.signal.aborted ||
            (runs.length && runs.at(-1).status !== 'completed')
          ) {
            runs.push({
              index,
              status: 'incomplete',
              stage: 'not-started',
              failure: 'batch-stopped',
            });
            continue;
          }
          runs.push(await runOne(index, request, controller.signal, onRun));
        }
        return { fixture, narrator, repetitions, freshWorker, runs };
      } finally {
        active = undefined;
      }
    },
    stop(reason = 'stopped-by-owner') {
      active?.abort(reason);
    },
    dispose() {
      active?.abort('page-unloaded');
      resetWorker();
    },
  };
}
