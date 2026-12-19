import './styles.css';
import workerUrl from './speech-worker.js?worker&url';
import artwork96 from './assets/brand/signal-tile-96.png?url&no-inline';
import artwork192 from './assets/brand/signal-tile-192.png?url&no-inline';
import artwork512 from './assets/brand/signal-tile-512.png?url&no-inline';
import gpuWorkerUrl from './speech-webgpu-worker.js?worker&url';
import { initialiseAudioPlayer } from './audio-player.js';
import { defaultNarrator, findNarrator, narrators } from './narrators.js';
import { resourceDelivery, secondsLabel } from './resource-timing.js';
import {
  fp32Revision,
  fp32Weights,
  speechModel,
  supportedAccelerationHost,
  supportedAccelerationAdapter,
} from './speech-config.js';
import {
  accelerated,
  compatibility,
  readInferencePreference,
  reserveAcceleration,
  saveInferencePreference,
} from './inference-preference.js';

const artwork = [
  {
    src: new URL(artwork96, location.href).href,
    sizes: '96x96',
    type: 'image/png',
  },
  {
    src: new URL(artwork192, location.href).href,
    sizes: '192x192',
    type: 'image/png',
  },
  {
    src: new URL(artwork512, location.href).href,
    sizes: '512x512',
    type: 'image/png',
  },
];

function createMediaMetadata(narrator) {
  const metadata = { title: 'Downlink briefing', artist: narrator };
  try {
    return new MediaMetadata({ ...metadata, artwork });
  } catch {
    // Keep the title and narrator if a browser rejects the artwork entries.
    return new MediaMetadata(metadata);
  }
}

const form = document.querySelector('#briefing-form');
const input = document.querySelector('#briefing-text');
const inputError = document.querySelector('#input-error');
const count = document.querySelector('#text-count-value');
const voice = document.querySelector('#voice');
const button = document.querySelector('#generate');
const status = document.querySelector('#status');
const error = document.querySelector('#error');
const modelProgress = document.querySelector('#model-progress');
const progressLabel = document.querySelector('#progress-label');
const firstUse = document.querySelector('#first-use');
const elapsed = document.querySelector('#elapsed');
const duration = document.querySelector('#duration');
const clipLabel = document.querySelector('#clip-label');
const transcript = document.querySelector('#clip-transcript');
const transcriptText = document.querySelector('#transcript-text');
const audio = document.querySelector('#audio');
const playerControls = document.querySelector('#audio-player');
const preference = document.querySelector('#inference-preference');
const gpuOption = document.querySelector('#accelerated-option');
const support = document.querySelector('#inference-support');
const inferenceNotice = document.querySelector('#inference-notice');
const consent = document.querySelector('#acceleration-consent');
const cancelGeneration = document.querySelector('#cancel-generation');
const storage = () => globalThis.localStorage;
const savedPreference = readInferencePreference(storage);
let observedInterruption = savedPreference.interruptedMarker;
let approvedInterruption = null;

for (const narrator of narrators) {
  voice.add(new Option(narrator.label, narrator.id));
}
voice.value = defaultNarrator.id;
// Capture focus before the player handles the error and disables its controls.
audio.addEventListener('error', recoverFromPlaybackError);
const player = initialiseAudioPlayer(playerControls, audio, {
  mediaSession: navigator.mediaSession,
  createMetadata:
    typeof MediaMetadata === 'function' ? createMediaMetadata : undefined,
});
const log = document.querySelector('#log');
const logEmpty = document.querySelector('#log-empty');

let worker;
let workerReady = false;
let workerStarted;
let currentWorkerUrl;
let workerBackend;
let workerModelReady = false;
let workerRequest;
let pendingBriefing;
let submissionCount = 0;
let clip;
let timer;
let deadline;

preference.value = compatibility;
if (observedInterruption !== null) {
  inferenceNotice.textContent =
    'Downlink could not confirm the previous accelerated request finished. Compatibility is selected. Nothing was resumed.';
}
if (globalThis.isSecureContext && supportedAccelerationHost(navigator)) {
  if (!savedPreference.available) {
    support.textContent =
      'Acceleration is unavailable because local recovery storage could not be accessed.';
  } else {
    navigator.gpu
      .requestAdapter()
      .then((adapter) => {
        if (!supportedAccelerationAdapter(adapter)) return;
        gpuOption.disabled = false;
        support.textContent =
          'Acceleration is experimental and only available on a supported desktop GPU. Compatibility is the default.';
        if (
          observedInterruption === null &&
          !pendingBriefing &&
          !preferenceTouched
        )
          preference.value = savedPreference.preference;
      })
      .catch(() => {});
  }
}
let preferenceTouched = false;
preference.addEventListener('change', () => {
  preferenceTouched = true;
  if (pendingBriefing || gpuOption.disabled) preference.value = compatibility;
  approvedInterruption =
    preference.value === accelerated ? observedInterruption : null;
  if (!saveInferencePreference(storage, preference.value)) {
    preference.value = compatibility;
    approvedInterruption = null;
    if (!gpuOption.disabled)
      inferenceNotice.textContent =
        'The preference could not be saved. Compatibility is selected.';
  } else {
    inferenceNotice.textContent = '';
  }
});

function record(message) {
  const item = document.createElement('li');
  item.textContent = new Date().toLocaleTimeString('en-AU') + ' — ' + message;
  log.append(item);
  logEmpty.hidden = true;
}

function updateCount() {
  count.textContent = input.value.length + ' / ' + input.maxLength;
}

function modelStage(message) {
  status.textContent = message;
  progressLabel.textContent = message;
  modelProgress.hidden = false;
  record(message);
}

function isCurrentRequest(request, phase) {
  return (
    pendingBriefing === request && !request.cancelled && request.phase === phase
  );
}

function finishRequest() {
  clearInterval(timer);
  clearTimeout(deadline);
  releaseAttempt(pendingBriefing);
  modelProgress.hidden = true;
  pendingBriefing = undefined;
  workerRequest = undefined;
  voice.disabled = false;
  preference.disabled = false;
  button.removeAttribute('aria-disabled');
  if (document.activeElement === cancelGeneration) button.focus();
  cancelGeneration.hidden = true;
}

function resetWorker() {
  worker?.terminate();
  worker = undefined;
  workerRequest = undefined;
  workerReady = false;
  workerModelReady = false;
  workerBackend = undefined;
}

function failRequest(message, diagnostic) {
  record(diagnostic);
  recordConnectivity();
  const request = pendingBriefing;
  if (request?.backend === accelerated) {
    fallback(request, diagnostic);
    return;
  }
  resetWorker();
  if (!request) return;
  finishRequest();
  if (request.fellBack)
    inferenceNotice.textContent =
      'Compatibility did not complete this request.';
  elapsed.textContent = clip ? secondsLabel(clip.generationSeconds) : '—';
  status.textContent = 'No new audio generated';
  error.textContent =
    request.fellBack && navigator.onLine === false
      ? 'Compatibility could not finish offline. Reconnect to load any missing speech assets and try again.'
      : message;
}

function recordConnectivity() {
  const online = navigator.onLine;
  const hint =
    typeof online === 'boolean'
      ? online
        ? 'online'
        : 'offline'
      : 'unavailable';
  record(
    'Browser connectivity hint: ' + hint + ' (does not verify reachability)',
  );
}

function recordWorkerDelivery() {
  record(
    'Speech worker script: ' +
      resourceDelivery(
        new URL(currentWorkerUrl, location.href).href,
        workerStarted,
      ),
  );
}

function requestAudio(request) {
  if (workerRequest !== request || !isCurrentRequest(request, 'starting'))
    return;
  request.phase = 'dispatched';
  const { text, voice } = request;
  armRequestDeadline(300_000);
  try {
    worker.postMessage({ text, voice });
  } catch {
    workerFailure('could not send the generation request');
  }
}

function clearAudio() {
  if (!clip) return;
  clipLabel.hidden = true;
  clipLabel.textContent = '';
  transcript.hidden = true;
  transcript.open = false;
  transcriptText.textContent = '';
  audio.hidden = true;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  URL.revokeObjectURL(clip.url);
  clip = undefined;
  player?.setClip();
  duration.textContent = '—';
}

function recordInputTokens({ tokenCount, tokenLimit }) {
  record(
    'Speech input: ' + tokenCount + ' tokens; effective limit: ' + tokenLimit,
  );
}

function rejectSpeechInput(inputTokens) {
  recordInputTokens(inputTokens);
  record('Briefing rejected before inference');
  const { text, submissionNumber } = pendingBriefing;
  const draftMatchesRequest = input.value.trim() === text;
  // Clear progress before announcing the field error in its own live region.
  // Keep Generate focused and avoid issuing a second announcement.
  status.textContent = '';
  finishRequest();
  elapsed.textContent = clip ? secondsLabel(clip.generationSeconds) : '—';
  if (draftMatchesRequest) {
    input.setAttribute('aria-invalid', 'true');
  }
  inputError.textContent =
    `Submission ${submissionNumber} rejected. ` +
    'This briefing is too long to generate in one go. Numbers and some words require extra processing. Shorten the text slightly and try again.';
}

function retireIdleWorker() {
  record('Idle speech worker stopped');
  if (!pendingBriefing && workerBackend === accelerated) {
    preference.value = compatibility;
    approvedInterruption = null;
    saveInferencePreference(storage, compatibility);
    inferenceNotice.textContent =
      'The accelerated engine stopped. Compatibility is selected.';
  }
  void retireWorker();
}

function handleWorkerMessage({ data }) {
  const request = workerRequest;
  if (!request) {
    if (data.type === 'failed') retireIdleWorker();
    return;
  }
  if (pendingBriefing !== request || request.cancelled) return;
  if (data.type === 'worker-ready') {
    if (workerReady || !isCurrentRequest(request, 'starting')) return;
  } else if (
    data.type !== 'failed' &&
    !isCurrentRequest(request, 'dispatched')
  ) {
    return;
  }
  switch (data.type) {
    case 'worker-ready':
      workerReady = true;
      record(
        'Speech worker ready in ' +
          secondsLabel((performance.now() - workerStarted) / 1000),
      );
      recordWorkerDelivery();
      record(
        'Worker capabilities: WebAssembly ' +
          (data.wasm ? 'available' : 'unavailable') +
          (data.wasm
            ? data.simd
              ? ' (SIMD validated)'
              : ' (SIMD not validated)'
            : '') +
          '; WebGPU API ' +
          (data.webgpu ? 'exposed' : 'not exposed'),
      );
      requestAudio(request);
      break;
    case 'diagnostic':
      record(data.message);
      break;
    case 'loading':
      modelStage('Preparing speech model');
      break;
    case 'finishing-model':
      modelStage('Finishing model preparation');
      break;
    case 'model-ready':
      workerModelReady = true;
      firstUse.hidden = true;
      record(
        'Kokoro model ready (' +
          (workerBackend === accelerated
            ? 'fp32 · mixed WebGPU/CPU'
            : 'q8 · WASM') +
          ')',
      );
      break;
    case 'model-reused':
      record('Reusing loaded Kokoro model');
      break;
    case 'generating': {
      armRequestDeadline(60_000);
      const start = performance.now();
      modelProgress.hidden = true;
      record('Generating with ' + pendingBriefing.narrator);
      elapsed.textContent = '0.0 s';
      timer = setInterval(() => {
        elapsed.textContent = secondsLabel((performance.now() - start) / 1000);
      }, 250);
      break;
    }
    case 'input-accepted':
      recordInputTokens(data.inputTokens);
      status.textContent = 'Generating audio';
      break;
    case 'input-rejected':
      rejectSpeechInput(data.inputTokens);
      break;
    case 'complete':
      workerRequest = undefined;
      request.phase = 'decoding';
      acceptClip(data, request);
      break;
    case 'failed':
      reportWorkerStageFailure(data.stage);
      break;
  }
}

function reportWorkerStageFailure(stage) {
  if (pendingBriefing?.backend === accelerated) {
    fallback(
      pendingBriefing,
      stage === 'model-assets' &&
        pendingBriefing.cachedOnly &&
        navigator.onLine !== false
        ? 'cached-assets-unavailable'
        : stage,
    );
    return;
  }
  switch (stage) {
    case 'worker-initialisation':
      workerFailure('runtime configuration failed');
      break;
    case 'request-message':
      workerFailure('could not decode the generation request');
      break;
    case 'worker-request':
      workerFailure('unexpected request handling error');
      break;
    case 'model-assets':
      failRequest(
        'The speech model could not be prepared before all model files were read. Check your connection and try again.',
        'Model preparation failed before required asset reads completed',
      );
      break;
    case 'model-initialisation':
      failRequest(
        'The model files were read, but the speech model could not be initialised. Try again.',
        'Model initialisation failed after required asset reads completed',
      );
      break;
    case 'first-voice-generation':
      failRequest(
        'Audio generation failed. Check your connection if this narrator has not been used before, then try again.',
        'Audio generation failed on first use of this narrator (voice retrieval or synthesis)',
      );
      break;
    default:
      failRequest(
        'Audio generation failed. Try again or use a shorter briefing.',
        'Audio synthesis failed',
      );
  }
}

function workerFailure(reason) {
  if (!workerRequest) {
    retireIdleWorker();
    return;
  }
  if (pendingBriefing !== workerRequest || workerRequest.cancelled) return;
  if (!workerReady) recordWorkerDelivery();
  if (pendingBriefing?.backend === accelerated && navigator.onLine === false) {
    fallback(pendingBriefing, 'worker-offline');
    return;
  }
  failRequest(
    workerReady
      ? 'The speech engine failed to complete the request. Try generating again.'
      : 'The speech engine could not start. Check your connection and try again.',
    (workerReady
      ? 'Speech worker failed after startup: '
      : 'Speech worker startup failed: ') + reason,
  );
}

function releaseAttempt(request, reservation = request?.reservation) {
  try {
    reservation?.release();
  } catch {
    if (pendingBriefing && pendingBriefing !== request) return;
    gpuOption.disabled = true;
    preference.value = compatibility;
    inferenceNotice.textContent =
      'Recovery storage could not be updated. Compatibility is selected.';
  }
}

let retiring;
let retiringWorker;
function retireWorker() {
  if (retiring) return retiring;
  if (!worker || workerBackend !== accelerated) {
    resetWorker();
    return;
  }
  const previous = worker;
  retiringWorker = previous;
  worker = undefined; // Ignore every stale response before requesting disposal.
  workerRequest = undefined;
  workerReady = false;
  workerModelReady = false;
  workerBackend = undefined;
  retiring = new Promise((resolve) => {
    const timeout = setTimeout(finish, 150);
    function finish() {
      clearTimeout(timeout);
      previous.removeEventListener('message', onMessage);
      previous.terminate();
      retiringWorker = undefined;
      resolve();
    }
    function onMessage({ data }) {
      if (data.type === 'disposed') finish();
    }
    previous.addEventListener('message', onMessage);
    try {
      previous.postMessage({ type: 'dispose' });
    } catch {
      finish();
    }
  }).finally(() => {
    retiring = undefined;
  });
  return retiring;
}

function armRequestDeadline(ms) {
  clearTimeout(deadline);
  const request = pendingBriefing;
  if (request?.backend === accelerated || request?.fellBack) {
    deadline = setTimeout(() => {
      if (pendingBriefing !== request || request.cancelled) return;
      if (request.backend === accelerated) fallback(request, 'timeout');
      else
        failRequest(
          'Compatibility did not respond. Try again.',
          'Compatibility fallback timed out',
        );
    }, ms);
  }
}

async function fallback(request, reason) {
  if (
    !request ||
    pendingBriefing !== request ||
    request.backend !== accelerated ||
    request.cancelled
  )
    return;
  clearTimeout(deadline);
  clearInterval(timer);
  request.discardCandidate?.();
  request.backend = compatibility;
  request.phase = 'fallback';
  request.fellBack = true;
  const offlineAssets =
    navigator.onLine === false &&
    ['model-assets', 'first-voice-generation', 'worker-offline'].includes(
      reason,
    );
  if (!offlineAssets && reason !== 'cached-assets-unavailable') {
    preference.value = compatibility;
    approvedInterruption = null;
    saveInferencePreference(storage, compatibility);
  }
  inferenceNotice.textContent = offlineAssets
    ? 'Accelerated assets may be unavailable offline. Trying Compatibility for this request.'
    : reason === 'cached-assets-unavailable'
      ? 'The cached accelerated model could not be loaded without a download. Trying Compatibility.'
      : 'Acceleration did not complete. Trying Compatibility once.';
  record('Using Compatibility after accelerated failure: ' + reason);
  await retireWorker();
  releaseAttempt(request);
  request.reservation = undefined;
  if (isCurrentRequest(request, 'fallback')) {
    request.phase = 'starting';
    startWorkerFor(request);
  }
}

function startWorkerFor(request) {
  if (!isCurrentRequest(request, 'starting') || workerRequest) return;
  if (retiring) {
    void retiring.then(() => startWorkerFor(request));
    return;
  }
  // Ownership begins at worker startup or dispatch, never during consent,
  // cache inspection, or reservation while a previous worker is idle.
  workerRequest = request;
  if (workerReady && workerBackend === request.backend) {
    status.textContent = 'Preparing audio';
    requestAudio(request);
    return;
  }
  status.textContent = 'Starting speech engine';
  workerStarted = performance.now();
  workerBackend = request.backend;
  currentWorkerUrl =
    request.backend === accelerated
      ? gpuWorkerUrl + (request.cachedOnly ? '?cached=1' : '')
      : workerUrl;
  armRequestDeadline(300_000);
  try {
    const currentWorker = new Worker(currentWorkerUrl, { type: 'module' });
    worker = currentWorker;
    currentWorker.addEventListener('message', (event) => {
      if (worker === currentWorker) handleWorkerMessage(event);
    });
    currentWorker.addEventListener('error', () => {
      if (worker !== currentWorker) return;
      workerFailure(
        workerReady
          ? 'worker error event'
          : 'module could not load or evaluate',
      );
    });
    currentWorker.addEventListener('messageerror', () => {
      if (worker === currentWorker)
        workerFailure('could not decode a worker response');
    });
  } catch {
    workerFailure('could not construct a module worker');
  }
}

async function cachedAcceleration() {
  try {
    const base =
      'https://huggingface.co/' +
      speechModel +
      '/resolve/' +
      fp32Revision +
      '/';
    const assets = await Promise.all(
      [
        'config.json',
        'tokenizer.json',
        'tokenizer_config.json',
        fp32Weights,
      ].map((file) =>
        globalThis.caches.match(base + file, {
          cacheName: 'transformers-cache',
        }),
      ),
    );
    return assets.every(Boolean);
  } catch {
    return false;
  }
}

function chooseAcquisition(request) {
  return new Promise((resolve) => {
    const listeners = new AbortController();
    function choose(event) {
      const choice = event.currentTarget.id;
      consent.close(choice);
    }
    const actions = ['download', 'decline', 'cancel'].map((name) =>
      document.querySelector('#acceleration-' + name),
    );
    for (const action of actions)
      action.addEventListener('click', choose, { signal: listeners.signal });
    function stop() {
      listeners.abort();
      request.cancelConsent = undefined;
    }
    consent.addEventListener(
      'close',
      () => {
        if (consent.open) return;
        stop();
        resolve(consent.returnValue);
      },
      { signal: listeners.signal },
    );
    request.cancelConsent = () => {
      stop();
      if (consent.open) consent.close();
      resolve('');
    };
    consent.returnValue = '';
    try {
      consent.showModal();
    } catch {
      stop();
      resolve(null);
    }
  });
}

async function beginAccelerated(request) {
  const reused = workerBackend === accelerated && workerModelReady;
  const cached = reused || (await cachedAcceleration());
  if (!isCurrentRequest(request, 'preflight')) return;
  request.cachedOnly = cached;
  if (!request.cachedOnly) {
    if (navigator.onLine === false) {
      inferenceNotice.textContent =
        'The accelerated model is not cached. Trying Compatibility offline.';
      request.backend = compatibility;
      request.fellBack = true;
    } else {
      const choice = await chooseAcquisition(request);
      if (!isCurrentRequest(request, 'preflight')) return;
      if (choice === 'acceleration-decline') request.backend = compatibility;
      else if (choice !== 'acceleration-download') {
        finishRequest();
        button.focus();
        status.textContent =
          choice === null ? 'No new audio generated' : 'Generation cancelled';
        if (choice === null)
          error.textContent =
            'The download confirmation could not open. Try again or select Compatibility in Settings.';
        elapsed.textContent = clip ? secondsLabel(clip.generationSeconds) : '—';
        return;
      }
      button.focus();
    }
  }
  if (request.backend === accelerated) {
    const reservation = await reserveAcceleration(
      storage,
      navigator.locks,
      crypto.randomUUID(),
      approvedInterruption,
      () => isCurrentRequest(request, 'preflight'),
    );
    if (!isCurrentRequest(request, 'preflight')) {
      releaseAttempt(request, reservation);
      return;
    }
    if (reservation.failure) {
      request.backend = compatibility;
      request.fellBack = true;
      preference.value = compatibility;
      approvedInterruption = null;
      if (reservation.failure === 'interrupted') {
        observedInterruption = reservation.interruptedMarker;
        inferenceNotice.textContent =
          'Downlink could not confirm an accelerated request finished. Using Compatibility. Reselect Accelerated to try again.';
      } else {
        inferenceNotice.textContent =
          reservation.failure === 'busy'
            ? 'Acceleration is in use in another Downlink tab. Using Compatibility.'
            : 'Acceleration could not start safely. Using Compatibility. Nothing was resumed.';
      }
    } else {
      request.reservation = reservation;
      observedInterruption = null;
      approvedInterruption = null;
    }
  }
  if (worker && workerBackend !== request.backend) await retireWorker();
  if (!isCurrentRequest(request, 'preflight')) return;
  request.phase = 'starting';
  startWorkerFor(request);
}

function acceptClip(data, request) {
  clearTimeout(deadline);
  let wav;
  let url;
  try {
    if (!(data.wav?.byteLength > 44) || !(data.seconds > 0))
      throw new Error('Invalid speech result');
    wav = new Blob([data.wav], { type: 'audio/wav' });
    url = URL.createObjectURL(wav);
  } catch {
    failRequest(
      'No playable audio was generated. Try again.',
      'Invalid speech result',
    );
    return;
  }
  function publish() {
    const previous = clip;
    if (previous) audio.pause();
    clip = {
      text: request.text,
      narrator: request.narrator,
      url,
      generationSeconds: data.elapsed,
      audioSeconds: data.seconds,
    };
    finishRequest();
    elapsed.textContent = secondsLabel(clip.generationSeconds);
    duration.textContent = secondsLabel(clip.audioSeconds);
    clipLabel.textContent = clip.narrator;
    transcriptText.textContent = clip.text;
    transcript.hidden = false;
    audio.src = clip.url;
    player?.setClip(clip.narrator);
    if (previous) URL.revokeObjectURL(previous.url);
    clipLabel.hidden = false;
    audio.hidden = Boolean(player);
    status.textContent = 'Audio generated';
    if (request.fellBack)
      inferenceNotice.textContent = 'Audio was generated using Compatibility.';
    record(
      'Generated ' +
        duration.textContent +
        ' of audio in ' +
        elapsed.textContent,
    );
    record(
      'Real-time factor: ' + (data.elapsed / data.seconds).toFixed(2) + '×',
    );
  }
  // Decode the replacement without relying on an offscreen media element
  // to preload far enough to fire canplay on iOS. No playback is started.
  if (!clip || typeof OfflineAudioContext !== 'function') {
    publish();
    return;
  }
  const timeout = setTimeout(() => finish('timed out'), 20_000);
  function finish(failure) {
    if (!request.discardCandidate) return;
    clearTimeout(timeout);
    request.discardCandidate = undefined;
    if (!failure && isCurrentRequest(request, 'decoding')) publish();
    else {
      URL.revokeObjectURL(url);
      if (failure !== 'cancelled' && isCurrentRequest(request, 'decoding'))
        failRequest(
          'The replacement audio could not be played. Try again.',
          'Replacement WAV decode ' + failure,
        );
    }
  }
  async function validateReplacement() {
    let decoded;
    try {
      const bytes = await wav.arrayBuffer();
      if (!request.discardCandidate) return;
      // A one-frame context at Kokoro's native 24 kHz is enough to decode.
      const decoder = new OfflineAudioContext(1, 1, 24_000);
      decoded = await decoder.decodeAudioData(bytes);
    } catch {
      finish('failed');
      return;
    }
    finish(decoded.length > 0 ? undefined : 'returned no samples');
  }
  request.discardCandidate = () => finish('cancelled');
  void validateReplacement();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (pendingBriefing) return;

  const text = input.value.trim();
  if (!text) {
    input.setCustomValidity(
      'Enter some briefing text before generating audio.',
    );
    input.reportValidity();
    return;
  }

  const narrator = findNarrator(voice.value);
  if (!narrator) {
    error.textContent = 'Choose a narrator and try again.';
    return;
  }

  pendingBriefing = {
    submissionNumber: ++submissionCount,
    text,
    voice: narrator.id,
    narrator: narrator.label,
    backend:
      preference.value === accelerated && !gpuOption.disabled
        ? accelerated
        : compatibility,
  };
  error.textContent = '';
  // Clear the persistent live region before the next asynchronous reply (ARIA19).
  inputError.textContent = '';
  input.removeAttribute('aria-invalid');
  voice.disabled = true;
  preference.disabled = true;
  cancelGeneration.hidden = false;
  // Keep the button focusable and its label stable while the submit guard
  // prevents another request. Progress is reported in the status region.
  button.setAttribute('aria-disabled', 'true');
  elapsed.textContent = '—';
  recordConnectivity();

  const request = pendingBriefing;
  if (request.backend === accelerated) {
    request.phase = 'preflight';
    beginAccelerated(request).catch(() => {
      if (isCurrentRequest(request, 'preflight')) fallback(request, 'startup');
    });
  } else {
    request.phase = 'starting';
    if (workerBackend === accelerated) void retireWorker();
    startWorkerFor(request);
  }
});

cancelGeneration.addEventListener('click', async () => {
  const request = pendingBriefing;
  if (!request || request.cancelled) return;
  request.cancelled = true;
  request.cancelConsent?.();
  clearInterval(timer);
  clearTimeout(deadline);
  request.discardCandidate?.();
  await retireWorker();
  if (pendingBriefing !== request) return;
  finishRequest();
  if (request.fellBack) inferenceNotice.textContent = '';
  elapsed.textContent = clip ? secondsLabel(clip.generationSeconds) : '—';
  status.textContent = 'Generation cancelled';
});
input.addEventListener('input', () => {
  input.setCustomValidity('');
  inputError.textContent = '';
  input.removeAttribute('aria-invalid');
  updateCount();
});

function recoverFromPlaybackError() {
  if (!clip || !audio.error) return;
  const focused = document.activeElement;
  const needsRecovery =
    focused === audio ||
    transcript.contains(focused) ||
    (playerControls?.contains(focused) && focused.matches(':enabled'));
  clearAudio();
  status.textContent = 'Audio unavailable';
  error.textContent =
    'This browser could not play the generated audio. Select Generate audio to try again.';
  if (needsRecovery) button.focus();
  record('Native audio playback failed');
}

window.addEventListener('pagehide', (event) => {
  // Keep the model and clip when Safari puts the page into its back/forward cache.
  if (event.persisted) return;
  clearInterval(timer);
  clearTimeout(deadline);
  pendingBriefing?.cancelConsent?.();
  pendingBriefing?.discardCandidate?.();
  pendingBriefing = undefined;
  resetWorker();
  retiringWorker?.terminate();
  // Leaving mid-request is an interruption, not consent to clear its marker.
  // The browser releases this document's origin lock when it is destroyed.
  clearAudio();
});

updateCount();
