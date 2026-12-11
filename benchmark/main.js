import './styles.css';
import speechWorkerUrl from '../src/speech-worker.js?worker&url';
import inferenceWorkerUrl from './inference-worker.js?worker&url';
import { defaultNarrator, findNarrator, narrators } from '../src/narrators.js';
import { resourceDelivery } from '../src/resource-timing.js';
import { probeContext } from './capabilities.js';
import { fixtures } from './fixtures.js';
import { experimentModes, inferenceConfigurations } from './inference.js';
import { createBenchmarkRunner, exportReport } from './runner.js';
import { inspectWaveform } from './waveform.js';

const form = document.querySelector('#benchmark');
const settings = document.querySelector('#settings');
const inference = document.querySelector('#inference');
const experimentMode = document.querySelector('#experiment-mode');
const fixtureSelect = document.querySelector('#fixture');
const narratorSelect = document.querySelector('#narrator');
const repetitions = document.querySelector('#repetitions');
const condition = document.querySelector('#condition');
const freshWorker = document.querySelector('#fresh-worker');
const stop = document.querySelector('#stop');
const probe = document.querySelector('#probe');
const status = document.querySelector('#status');
const runs = document.querySelector('#runs');
const audio = document.querySelector('#audio');
const report = document.querySelector('#report');
const copy = document.querySelector('#copy');
let clipUrl;
let batch;
let capabilities;
let probing = false;
let workerUrl = new URL(speechWorkerUrl, location.href).href;

for (const [id, config] of Object.entries(inferenceConfigurations)) {
  inference.add(new Option(config.label, id));
}
for (const [id, label] of Object.entries(experimentModes)) {
  experimentMode.add(new Option(label, id));
}
inference.addEventListener('change', () => {
  experimentMode.disabled = inference.value === 'q8-wasm';
});

for (const fixture of fixtures) {
  fixtureSelect.add(
    new Option(
      fixture.label + ' · ' + fixture.characters + ' characters',
      fixture.id,
    ),
  );
}
for (const narrator of narrators) {
  narratorSelect.add(new Option(narrator.label, narrator.id));
}
narratorSelect.value = defaultNarrator.id;

function selectedFixture() {
  return fixtures.find(({ id }) => id === fixtureSelect.value);
}

function showFixture() {
  document.querySelector('#fixture-text').textContent = selectedFixture().text;
}

function clearAudio() {
  if (!clipUrl) return;
  audio.pause();
  audio.removeAttribute('src');
  audio.hidden = true;
  audio.load();
  URL.revokeObjectURL(clipUrl);
  clipUrl = undefined;
}

function prepareAudio(wav, signal) {
  clearAudio();
  return new Promise((resolve) => {
    const listeners = new AbortController();
    const listen = { signal: listeners.signal };
    const timer = setTimeout(() => finish('audio-readiness-timeout'), 20_000);
    function finish(failure = null) {
      clearTimeout(timer);
      listeners.abort();
      resolve(failure);
    }
    audio.addEventListener('canplay', () => finish(), listen);
    audio.addEventListener('error', () => finish('audio-error'), listen);
    signal.addEventListener('abort', () => finish(), listen);
    try {
      clipUrl = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      audio.hidden = false;
      audio.src = clipUrl;
      audio.load();
    } catch {
      finish('audio-setup');
    }
  });
}

const runner = createBenchmarkRunner({
  createWorker: () => new Worker(workerUrl, { type: 'module' }),
  prepareAudio,
  inspectWaveform,
  workerDelivery: (start) => resourceDelivery(workerUrl, start),
});

function appendRun(run) {
  const item = document.createElement('li');
  item.textContent =
    run.status === 'completed'
      ? run.worker +
        ' worker, ' +
        run.model +
        ' model · ' +
        (run.generationMs / 1000).toFixed(2) +
        ' s generation · ' +
        run.audioSeconds.toFixed(2) +
        ' s audio · ' +
        run.realTimeFactor.toFixed(2) +
        '× real time · ' +
        (run.submitToPlayableMs / 1000).toFixed(2) +
        ' s to playable'
      : run.status + ' · ' + run.stage + ' · ' + run.failure;
  runs.append(item);
}

function refreshReport() {
  if (!batch) return;
  report.value = exportReport(batch, {
    owner: {
      device: document.querySelector('#device').value.trim(),
      observations: document.querySelector('#notes').value.trim(),
    },
    capabilities,
  });
  copy.disabled = false;
}

function browserContext() {
  return {
    onlineHint: navigator.onLine,
    visibility: document.visibilityState,
    secureContext: isSecureContext,
    crossOriginIsolated,
  };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (settings.disabled || probing) return;
  const selectedCondition = condition.value;
  const { label, ...requestedInference } =
    inferenceConfigurations[inference.value];
  const experimental = requestedInference.backend === 'webgpu';
  const mode = experimental ? experimentMode.value : 'timing';
  const requestedRuns = mode === 'timing' ? Number(repetitions.value) : 1;
  const nextWorkerUrl = new URL(
    experimental ? inferenceWorkerUrl : speechWorkerUrl,
    location.href,
  );
  if (experimental) {
    nextWorkerUrl.searchParams.set('configuration', inference.value);
    nextWorkerUrl.searchParams.set('mode', mode);
  }
  if (nextWorkerUrl.href !== workerUrl) runner.dispose();
  workerUrl = nextWorkerUrl.href;
  settings.disabled = true;
  probe.disabled = true;
  stop.disabled = false;
  copy.disabled = true;
  document.querySelector('#copy-status').textContent = '';
  batch = undefined;
  report.value = '';
  runs.replaceChildren();
  const started = { time: new Date().toISOString(), ...browserContext() };
  status.textContent = 'Running 1 of ' + requestedRuns + '…';
  try {
    const result = await runner.run({
      fixture: selectedFixture(),
      narrator: findNarrator(narratorSelect.value),
      repetitions: requestedRuns,
      freshWorker: freshWorker.checked || mode !== 'timing',
      onRun(run) {
        if (run.status === 'completed' && run.index < requestedRuns) {
          status.textContent =
            'Running ' + (run.index + 1) + ' of ' + requestedRuns + '…';
        }
      },
    });
    batch = {
      build: {
        ...globalThis.__DOWNLINK_BENCHMARK_BUILD__,
        harnessAsset: new URL(import.meta.url).pathname,
        workerAsset: nextWorkerUrl.pathname,
      },
      requestedInference,
      mode,
      measurement: experimental
        ? label + ' · ' + experimentModes[mode]
        : 'Production worker timings and page audio readiness; no detailed profiling',
      browser: { userAgent: navigator.userAgent, platform: navigator.platform },
      selectedCondition,
      started,
      ended: { time: new Date().toISOString(), ...browserContext() },
      ...result,
    };
    result.runs.forEach(appendRun);
    const finished = result.runs.filter(
      ({ status }) => status === 'completed',
    ).length;
    status.textContent =
      finished + ' of ' + requestedRuns + ' runs reached playable audio.';
    refreshReport();
  } catch {
    status.textContent = 'The benchmark could not start.';
  } finally {
    settings.disabled = false;
    probe.disabled = false;
    stop.disabled = true;
  }
});

function probeWorker() {
  return new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker(new URL('./probe-worker.js', import.meta.url), {
        type: 'module',
      });
    } catch {
      resolve({ failure: 'worker-construction' });
      return;
    }
    const timer = setTimeout(
      () => finish({ failure: 'worker-probe-timeout' }),
      18_000,
    );
    function finish(result) {
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    }
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => finish({ failure: 'worker-load' });
    worker.onmessageerror = () => finish({ failure: 'worker-message' });
  });
}

probe.addEventListener('click', async () => {
  if (probing || settings.disabled) return;
  probing = true;
  settings.disabled = true;
  probe.disabled = true;
  status.textContent = 'Checking capabilities without loading a speech model…';
  try {
    capabilities = {
      time: new Date().toISOString(),
      mainThread: await probeContext(),
      dedicatedWorker: await probeWorker(),
      note: 'Capability check only; Kokoro was not run.',
    };
    document.querySelector('#capability-output').textContent = JSON.stringify(
      capabilities,
      null,
      2,
    );
    document.querySelector('#capabilities').hidden = false;
    refreshReport();
    status.textContent =
      'Capability check finished. See results for successes or failures.';
  } catch {
    status.textContent = 'The capability check could not finish.';
  } finally {
    probing = false;
    settings.disabled = false;
    probe.disabled = false;
  }
});

copy.addEventListener('click', async () => {
  refreshReport();
  const copyStatus = document.querySelector('#copy-status');
  try {
    await navigator.clipboard.writeText(report.value);
    copyStatus.textContent = 'JSON copied.';
  } catch {
    report.focus();
    report.select();
    copyStatus.textContent =
      'Use your browser’s Copy action to copy the selected JSON.';
  }
});
for (const id of ['#device', '#notes']) {
  document.querySelector(id).addEventListener('input', refreshReport);
}
fixtureSelect.addEventListener('change', showFixture);
stop.addEventListener('click', () => runner.stop());
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) {
    runner.dispose();
    clearAudio();
  }
});
showFixture();
