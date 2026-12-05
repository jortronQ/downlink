# Downlink

**Your personal audio briefing.**

Downlink turns a written briefing into natural-sounding audio in your browser. The first milestone proves on-device speech synthesis and native audio playback with two English narrators: Isabella (British English, default) and Heart (American English).

## Browser requirements

- **Primary mobile:** Chrome on iOS.
- **Secondary mobile:** Safari on iOS.
- **Desktop:** Chrome, Safari and Firefox.

Downlink requires module workers, WebAssembly SIMD and native WAV playback. Prefer feature detection and handle failures rather than relying on browser identification. No WebGPU or cross-origin isolation is required. Test Chrome and Safari separately on iPhone: shared WebKit foundations do not guarantee identical behaviour.

## Run locally

Use Node.js 24 LTS and npm.

```sh
npm ci
npm run dev
```

Open [http://localhost:5173/downlink/](http://localhost:5173/downlink/). Edit the sample or paste a short English briefing, choose a narrator and select **Generate audio**. When audio is ready, press Play in the native audio player. Its available controls, including playback speed, depend on the browser.

To check the production artefact:

```sh
npm run lint
npm run format:check
npm test
npm run build
npm run preview
```

Open [http://localhost:4173/downlink/](http://localhost:4173/downlink/). The preview serves the production assets; the deployed site does not need a running Vite server.

## Speech and privacy

- Your briefing is processed in a browser worker. Downlink does not submit your text, send analytics or save briefings or audio. Closing or reloading the page discards the generated clip.
- The initial request downloads the public model and tokenizer from Hugging Face. The q8 weights are roughly 92 MB; the GitHub Pages site also serves the approximately 22 MB WebAssembly runtime. Each narrator's voice file is fetched on first use. Asset hosts receive ordinary network request metadata, not your text. Kokoro and its runtime may cache public assets in the browser where supported; offline use is not a v0.1 feature.
- Download progress reflects only the model weights, when a usable byte total is available. Initialisation is indeterminate. Generation time includes synthesis, WAV encoding and any first-use voice fetch, but excludes model download and initialisation.
- This release limits the editor to 350 characters for short compatibility tests. Kokoro has a finite phoneme context; if unusually dense text such as long runs of numbers sounds cut off, try a shorter sample. Long-form, multi-part generation is on the roadmap.
- Keep Downlink in the foreground while generating on iPhone. Generation speed and memory use depend on the device; mobile browsers can suspend background work or discard tabs under memory pressure.

The implementation follows the current [Kokoro.js docs](https://github.com/hexgrad/kokoro/tree/main/kokoro.js) and adapts the worker pattern from [Kokoro Web](https://huggingface.co/spaces/webml-community/kokoro-web). It uses the newer [Kokoro-82M-v1.0-ONNX model](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) for both voices, with single-threaded WASM instead of depending on the reference Space's custom isolation headers.

## Deploy to GitHub Pages

1. Use `jortronQ/downlink` on GitHub (create it if needed). Use a public repository or a GitHub plan that supports Pages for the repository's visibility. In **Settings → Pages**, select **GitHub Actions** as the source.
2. Commit the project, then set the local remote with `git remote add origin https://github.com/jortronQ/downlink.git` if it is not already configured. Push with `git push -u origin main`. The workflow checks and builds the app, uploads `dist`, and deploys it. You can also run **Check and deploy Downlink** from the **Actions** tab on `main`. Pull requests run checks only.
3. Open [https://jortronq.github.io/downlink/](https://jortronq.github.io/downlink/) from the deployment summary. No custom secrets or additional services are required. If you rename the repository, update the Vite base to match.

## v0.1 acceptance checklist

Run the checklist against the production site in Chrome on iOS first, then Safari on iOS, and in Chrome, Safari and Firefox on desktop. Record results separately with browser and OS versions. Local desktop Chrome production smoke tests passed during initial development; live Pages and full cross-browser verification are pending. Only the owner can mark the iPhone checks complete.

- [ ] Open the Pages URL directly in each browser. Check that it loads and stays legible in light and dark mode, at larger text sizes and, on iPhone, in portrait.
- [ ] With a fresh browser context and a network connection, generate the sample with Isabella. Confirm that the module worker starts, WebAssembly initialises and inference succeeds. Check that download and initialisation status are announced and the generation timer advances.
- [ ] Play the result with the native player. Confirm that it is intelligible, then pause, resume and seek. Try changing playback speed where the browser exposes that control. Repeat playback with silent mode on in both iPhone browsers.
- [ ] Generate again with Heart. Confirm the diagnostic log reports model reuse and the new clip sounds distinct and intelligible.
- [ ] Compare the reported generation time and audio duration with what you observe. Confirm a second tap on Generate does not start another request while busy.
- [ ] Disconnect the network before first use in a fresh context. Confirm there is a useful error, then reconnect and retry. Check that diagnostics do not contain briefing text.
- [ ] Where browser inspection is available, confirm the worker only requests public speech assets and same-origin runtime assets, never briefing text.
- [ ] Check browser storage in a normal session and in a private or storage-restricted session where available. Check whether public model and voice assets are cached or fetched again after reload. With a network connection, generation must not require a persistent cache. Confirm that neither briefing text nor generated clips persist after reload.
- [ ] Record which browser-provided media controls appear during playback (for example, on the iPhone Lock Screen or in Control Centre). Try play and pause where provided and check that the in-page player still works when system controls are absent. Custom Media Session metadata and action handlers are v0.2 work, not v0.1 acceptance requirements.
- [ ] Confirm the production build, lint, formatting and automated tests pass.

## Roadmap

### v0.2 — Podcast experience

- Chapter-based briefings, progressive audio generation, a generation queue and playback buffering.
- Automatic chapter advancement, previous and next chapter controls, and skip forward and backward controls.
- Adjustable playback speed, transcript navigation and Media Session API integration.

### v0.3 — Personal library

- Persistent briefing and audio storage using IndexedDB, with a previously generated briefing library.
- Resume playback position and persist voice and playback preferences.
- Model caching and storage management.

### v0.4 — Briefing integration

- Versioned JSON import format, plus plain-text and Markdown imports.
- Briefing title, date, chapters and source attribution.
- Convenient import of ChatGPT-generated content and shareable or downloadable briefing files.

### v1.0 — Progressive web application

- Web app manifest, service worker, offline functionality and home-screen installation where supported.
- Performance optimisation and WebGPU acceleration where practical.
- Comprehensive accessibility and cross-browser testing.

Downlink is MIT-licensed. Kokoro and its model are separately licensed under Apache 2.0.
