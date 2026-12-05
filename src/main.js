import './styles.css';

const form = document.querySelector('#briefing-form');
const input = document.querySelector('#briefing-text');
const count = document.querySelector('#text-count');
const voice = document.querySelector('#voice');
const button = document.querySelector('#generate');
const status = document.querySelector('#status');
const error = document.querySelector('#error');
const modelProgress = document.querySelector('#model-progress');
const progress = document.querySelector('#progress');
const progressLabel = document.querySelector('#progress-label');
const firstUse = document.querySelector('#first-use');
const elapsed = document.querySelector('#elapsed');
const duration = document.querySelector('#duration');
const clip = document.querySelector('#clip');
const clipLabel = document.querySelector('#clip-label');
const audio = document.querySelector('#audio');
const log = document.querySelector('#log');
const logEmpty = document.querySelector('#log-empty');

let worker;
let busy = false;
let audioUrl;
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
  progress.removeAttribute('value');
  modelProgress.hidden = false;
  record(message);
}

function finishRequest() {
  clearInterval(timer);
  modelProgress.hidden = true;
  busy = false;
  input.readOnly = false;
  voice.disabled = false;
  button.removeAttribute('aria-disabled');
  button.textContent = 'Generate audio';
}

function resetWorker() {
  worker?.terminate();
  worker = undefined;
}

function failRequest(message, diagnostic) {
  finishRequest();
  status.textContent = 'No new audio generated';
  error.textContent = message;
  record(diagnostic);
}

function clearAudio() {
  if (!audioUrl) return;
  clip.hidden = true;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  URL.revokeObjectURL(audioUrl);
  audioUrl = undefined;
  duration.textContent = '—';
}

function handleWorkerMessage({ data }) {
  switch (data.type) {
    case 'loading':
      modelStage('Loading speech model');
      break;
    case 'download':
      if (status.textContent !== 'Downloading speech model') {
        modelStage('Downloading speech model');
      }
      if (data.total) {
        progress.max = data.total;
        progress.value = data.loaded;
      }
      break;
    case 'initialising':
      modelStage('Initialising speech model');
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
      status.textContent = 'Generating audio';
      record('Generating with ' + voice.selectedOptions[0].label);
      elapsed.textContent = '0.0 s';
      timer = setInterval(() => {
        elapsed.textContent =
          ((performance.now() - start) / 1000).toFixed(1) + ' s';
      }, 250);
      break;
    }
    case 'complete':
      finishRequest();
      elapsed.textContent = data.elapsed.toFixed(1) + ' s';
      duration.textContent = data.seconds.toFixed(1) + ' s';
      clipLabel.textContent = voice.selectedOptions[0].label;
      audioUrl = URL.createObjectURL(
        new Blob([data.wav], { type: 'audio/wav' }),
      );
      audio.src = audioUrl;
      clip.hidden = false;
      status.textContent = 'Audio ready to play';
      record(
        'Generated ' +
          duration.textContent +
          ' of audio in ' +
          elapsed.textContent,
      );
      break;
    case 'failed':
      // An inference error can leave the underlying runtime unable to run again.
      resetWorker();
      if (data.stage === 'model') {
        failRequest(
          'The speech model could not be prepared. Check your connection and try again. If it keeps failing, try a newer browser.',
          'Model preparation failed (' + data.name + ')',
        );
      } else {
        failRequest(
          'Audio generation failed. Check your connection if this is the first use of this narrator, or try a shorter briefing.',
          'Audio generation failed (' + data.name + ')',
        );
      }
      break;
  }
}

function workerStopped() {
  resetWorker();
  failRequest(
    'The speech engine stopped unexpectedly. Try again or close other tabs to free up memory.',
    'Speech worker stopped unexpectedly',
  );
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy) return;

  const text = input.value.trim();
  if (!text) {
    input.setCustomValidity(
      'Enter some briefing text before generating audio.',
    );
    input.reportValidity();
    return;
  }

  busy = true;
  error.textContent = '';
  input.readOnly = true;
  voice.disabled = true;
  button.setAttribute('aria-disabled', 'true');
  button.textContent = 'Preparing audio…';
  clearAudio();
  elapsed.textContent = '—';
  status.textContent = 'Starting speech engine';

  try {
    if (!worker) {
      worker = new Worker(new URL('./speech-worker.js', import.meta.url), {
        type: 'module',
      });
      worker.addEventListener('message', handleWorkerMessage);
      worker.addEventListener('error', workerStopped);
      worker.addEventListener('messageerror', workerStopped);
    }
    worker.postMessage({ text, voice: voice.value });
  } catch {
    workerStopped();
  }
});

input.addEventListener('input', () => {
  input.setCustomValidity('');
  updateCount();
});

audio.addEventListener('error', () => {
  if (!audioUrl) return;
  clearAudio();
  status.textContent = 'Audio unavailable';
  error.textContent =
    'This browser could not play the generated audio. Try generating it again.';
  record('Native audio playback failed');
});

window.addEventListener('pagehide', (event) => {
  // Keep the model and clip when Safari puts the page into its back/forward cache.
  if (event.persisted) return;
  clearInterval(timer);
  resetWorker();
  clearAudio();
});

updateCount();
