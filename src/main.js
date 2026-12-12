import './styles.css';
import workerUrl from './speech-worker.js?worker&url';
import artwork96 from './assets/brand/signal-tile-96.png?url&no-inline';
import artwork192 from './assets/brand/signal-tile-192.png?url&no-inline';
import artwork512 from './assets/brand/signal-tile-512.png?url&no-inline';
import { initialiseAudioPlayer } from './audio-player.js';
import { defaultNarrator, findNarrator, narrators } from './narrators.js';
import { resourceDelivery, secondsLabel } from './resource-timing.js';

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
let pendingBriefing;
let clip;
let timer;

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

function finishRequest() {
  clearInterval(timer);
  modelProgress.hidden = true;
  pendingBriefing = undefined;
  voice.disabled = false;
  button.removeAttribute('aria-disabled');
}

function resetWorker() {
  worker?.terminate();
  worker = undefined;
  workerReady = false;
}

function failRequest(message, diagnostic) {
  resetWorker();
  record(diagnostic);
  recordConnectivity();
  if (pendingBriefing) {
    clearAudio();
    finishRequest();
    status.textContent = 'No new audio generated';
    error.textContent = message;
  }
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
      resourceDelivery(new URL(workerUrl, location.href).href, workerStarted),
  );
}

function requestAudio() {
  if (!pendingBriefing) return;
  const { text, voice } = pendingBriefing;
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
  const draftMatchesRequest = input.value.trim() === pendingBriefing.text;
  finishRequest();
  elapsed.textContent = clip ? secondsLabel(clip.generationSeconds) : '—';
  // Let the field alert announce the rejection without moving focus or
  // publishing a competing completion message to the status region.
  status.textContent = '';
  if (draftMatchesRequest) {
    input.setAttribute('aria-invalid', 'true');
  }
  inputError.textContent =
    'This briefing is too long to generate in one go. Numbers and some words require extra processing. Shorten the text slightly and try again.';
}

function handleWorkerMessage({ data }) {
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
          (data.webgpu ? 'exposed (not used)' : 'not exposed'),
      );
      requestAudio();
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
      firstUse.hidden = true;
      record('Kokoro model ready (q8 · WASM)');
      break;
    case 'model-reused':
      record('Reusing loaded Kokoro model');
      break;
    case 'generating': {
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
      clearAudio();
      status.textContent = 'Generating audio';
      break;
    case 'input-rejected':
      rejectSpeechInput(data.inputTokens);
      break;
    case 'complete':
      clearAudio();
      clip = {
        ...pendingBriefing,
        url: URL.createObjectURL(new Blob([data.wav], { type: 'audio/wav' })),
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
      clipLabel.hidden = false;
      audio.hidden = Boolean(player);
      status.textContent = 'Audio generated';
      record(
        'Generated ' +
          duration.textContent +
          ' of audio in ' +
          elapsed.textContent,
      );
      if (data.seconds > 0) {
        record(
          'Real-time factor: ' + (data.elapsed / data.seconds).toFixed(2) + '×',
        );
      }
      break;
    case 'failed':
      reportWorkerStageFailure(data.stage);
      break;
  }
}

function reportWorkerStageFailure(stage) {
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
  if (!workerReady) recordWorkerDelivery();
  failRequest(
    workerReady
      ? 'The speech engine failed to complete the request. Try generating again.'
      : 'The speech engine could not start. Check your connection and try again.',
    (workerReady
      ? 'Speech worker failed after startup: '
      : 'Speech worker startup failed: ') + reason,
  );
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
    text,
    voice: narrator.id,
    narrator: narrator.label,
  };
  error.textContent = '';
  // Clear the persistent alert before each attempt so the same rejection can
  // be inserted again when the asynchronous worker reply arrives (ARIA19).
  inputError.textContent = '';
  input.removeAttribute('aria-invalid');
  voice.disabled = true;
  // Keep the button focusable and its label stable while the submit guard
  // prevents another request. Progress is reported in the status region.
  button.setAttribute('aria-disabled', 'true');
  elapsed.textContent = '—';
  recordConnectivity();

  if (workerReady) {
    status.textContent = 'Preparing audio';
    requestAudio();
    return;
  }
  status.textContent = 'Starting speech engine';
  workerStarted = performance.now();
  try {
    const currentWorker = new Worker(workerUrl, { type: 'module' });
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
  resetWorker();
  clearAudio();
});

updateCount();
