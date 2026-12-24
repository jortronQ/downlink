# Downlink development

For setup and everyday use, see the [README](./README.md).

## Roadmap

The roadmap describes release goals. Track actionable work in [GitHub Issues](https://github.com/jortronQ/downlink/issues) and release progress in [GitHub Milestones](https://github.com/jortronQ/downlink/milestones).

### v0.1.1 — Cache diagnostics and performance instrumentation

- Implemented; see the [cache verification results](#v011-cache-verification).

### v0.1.2 — Accessible custom audio player

- Shipped in the [v0.1.2 prerelease](https://github.com/jortronQ/downlink/releases/tag/v0.1.2): accessible playback controls, 15-second skips, adjustable speed, basic Media Session integration where supported, and the A01–A04 accessibility refinements.

### v0.1.3 — Speech generation optimisation

- Benchmark q8 single-threaded WASM and evaluate alternatives, including WebGPU. Keep q8 WASM as the known-good baseline and fallback. Consider optional WebGPU in this milestone if benchmarks show meaningful gains with acceptable voice quality, reliability, offline operation and target-browser compatibility. Changing the production default requires explicit owner approval based on benchmark evidence.
- Carry forward outstanding manual accessibility, playback and cache verification.

### v0.2.0 — Long-form text chunking and generation queue

- Chapter-based briefings, progressive audio generation and playback buffering.

### v0.2.1 — Continuous playback and chapter navigation

- Automatic chapter advancement, previous and next chapter controls, transcript navigation and chapter-aware Media Session integration.

### v0.3.0 — Personal library

- Persistent briefing and audio storage using IndexedDB, with a previously generated briefing library.
- Resume playback position and persist voice and playback preferences.
- Model caching and storage management.

### v0.4.0 — Briefing integration

- Versioned JSON import format, plus plain-text and Markdown imports.
- Briefing title, date, chapters and source attribution.
- Convenient import of ChatGPT-generated content and shareable or downloadable briefing files.

### v1.0.0 — Progressive web application

- Web app manifest, service worker, offline functionality and home-screen installation where supported.
- Reassess production acceleration for long-form workloads as browser and runtime capabilities evolve.
- Comprehensive accessibility and cross-browser testing.

## Issue and release workflow

For work shared by ChatGPT, Codex and the owner, see the [collaboration pilot](./COLLABORATION.md).

1. Check for an existing issue before opening one. Record the objective, scope, requirements, acceptance criteria and dependencies, and assign the appropriate labels and release milestone. Keep the detailed backlog in GitHub, not in this guide.
2. Link pull requests to the issues they address and use `Closes #N` only when the issue is fully resolved. Record manual results on the relevant issue, including the build, browser, OS and assistive technology versions where applicable. Prioritise Chrome on iPhone, then Safari on iPhone, then desktop Chrome, Safari and Firefox. Only count iPhone checks as complete once the owner verifies them.
3. Before a release, review the milestone, the automated checks, the production-build checks and the required manual evidence. Distinguish release-blocking defects from broader verification: keep non-blocking gaps visible and carry them forward as needed without holding up development of later milestones.
4. Prepare the version metadata, [changelog](./CHANGELOG.md) and draft release notes on the feature branch. Open a draft pull request to protected `main` and request technical review of the exact head SHA. Wait for passing checks and explicit owner approval of that SHA before merging. Merging into `main` triggers Pages deployment; the approval must cover both.
5. Verify the Pages deployment from the intended `main` commit. With separate owner authorisation, tag that commit using three-component semantic versioning (`vMAJOR.MINOR.PATCH`), publish the GitHub release notes with changes, validation and known limitations, and close the milestone once outstanding issues have an agreed disposition. Publishing a GitHub release does not deploy Pages.

## Automated checks and production preview

Run the automated checks, then build and serve the production artefact:

```sh
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm preview
```

Open [http://localhost:4173/downlink/](http://localhost:4173/downlink/). The preview serves the production assets; the deployed site does not need a running Vite server.

## Package manager benchmark

On Node.js 24.24.0 and Apple Silicon with APFS, pnpm 12.30.1 preserved all 251 locked dependency versions and integrity hashes from npm. Median installs were 1.53× faster with cold caches against a local registry mirror and 12.37× faster with warm caches offline. With APFS cloning, the project plus retained cache and auxiliary state occupied 433.6 MiB with pnpm versus 621.8 MiB with npm. These results do not establish public-registry or CI performance.

See the [package manager benchmark report](./benchmark-results/package-manager/REPORT.md) for the complete results, reproducibility commands and raw evidence.

## Speech benchmark (v0.1.3)

[Issue #2](https://github.com/jortronQ/downlink/issues/2) records the desktop investigation. [Issue #3](https://github.com/jortronQ/downlink/issues/3) establishes the unchanged baseline; [#17](https://github.com/jortronQ/downlink/issues/17) expands the voice set after initial baseline measurements, and [#4](https://github.com/jortronQ/downlink/issues/4) compares inference configurations. The comparison reference is the tagged [v0.1.2 production build](https://github.com/jortronQ/downlink/releases/tag/v0.1.2), with q8 WASM, one thread and default synthesis speed. Keep that artefact, or rebuild the tag in a separate checkout, for the production UI check. Do not compare a development-server build.

The local benchmark loads the same production speech worker and matched runtime without changing the production page. It builds into `dist-benchmark`, separate from Pages' `dist`. See the [owner-verified Chrome-on-iPhone screening record](./benchmark-results/README.md) for raw exports and the primary Heart near-limit reference.

For the benchmark-only floating-point WebGPU experiments, see the [desktop screening record](./benchmark-results/webgpu-desktop.md) and the [acceptance review and proposed #5 architecture](./benchmark-results/screening-conclusion.md). Use **q8 WASM · production control** for baseline runs. WebGPU runs can fetch separate fp32 (326 MB) or fp16 (163 MB) weights; **GPU kernel evidence** and **Reject CPU node placement** are one-shot diagnostics, not timing modes. Regular WebGPU timing permits mixed placement and does not retry on WASM. Keep the diagnostics separate from comparison timing.

**Owner desktop listening gate ([#4](https://github.com/jortronQ/downlink/issues/4)): passed.** Heart produced complete, clear, good-quality audio with the short and near-limit fixtures on both q8 WASM and fp32 WebGPU, with no unexpected silence, distortion, missing words or premature endings. The owner found fp32 slightly clearer, with possibly more tonal nuance; this is a subjective impression, not a measured quality improvement. fp32 remains a desktop candidate. Retain default graph optimisation and production q8 WASM. Do not repeat fp32 on the tested iPhone 13 path; newer iPhones can still be screened with the existing benchmark when approved.

#### Chrome on iPhone: one untraced fp32 recovery diagnostic

The [initial iPhone compatibility attempt](https://github.com/jortronQ/downlink/issues/4#issuecomment-7623872242) flashed white/grey and reloaded without audio or an export. The failure phase and cause are unknown. This diagnostic separates model preparation from first inference; it is not a performance run or a retry loop.

**Owner follow-up: interrupted before model ready.** On iPhone 13, iOS 27.2.1 (24B156), Chrome 158.0.8127.86, the [recovered untraced fp32 checkpoint](./benchmark-results/webgpu-iphone-fp32-preparation.json) reported an initial weight cache miss, the weight-read callback at 31.052 s, and creation of the actual ORT GPU device at 40.188 s. The next checkpointed phase was session initialisation. Those are elapsed checkpoint times, not download or crash timings. No model-ready checkpoint was reached and the preparation-only action did not request synthesis. The evidence narrows the interruption to the preparation path after device creation; it cannot distinguish parsing, optimisation, allocation/upload or a process failure. Do not repeat the phone run pending review.

1. Run `pnpm benchmark:build` and serve the built benchmark over trusted HTTPS, for example with `pnpm benchmark:tunnel`. Reuse the original tunnel and origin if still available; a new hostname cannot see the old browser caches. Do not clear caches. Open the remote `/downlink/benchmark.html` in Chrome on iPhone 13. Note the iOS and Chrome versions, approximate time, power state and whether the origin is new. Copy or export an existing checkpoint before starting a new one.
2. Select **fp32 WebGPU · CPU partitioning allowed**. Set the cache/network label to match what is known (use **Other** if uncertain). Tap **Prepare model only** once. Do not tap **Run benchmark**, and do not select another precision. The diagnostic automatically uses a fresh worker, no GPU profiling and no strict placement, regardless of the timing controls.
3. **Only if Model ready appears**, tap **Generate Heart short once**. That action reuses the same prepared worker and ignores the timing fixture, narrator and repetition controls. Play the resulting clip and listen through “This clip should last a few seconds.” Copy or export the checkpoint and stop; do not start near-limit runs yet.
4. If preparation or generation fails or the page reloads, copy or export the checkpoint without retrying. A saved active attempt is shown as **interrupted**, not a confirmed process crash. If no checkpoint survives, report the visible symptom, storage warning if seen, and approximate time. Nothing resumes automatically. **Clear checkpoint** removes only the diagnostic record, not the model or narrator caches.

The checkpoint uses one origin-local, text-free record. It captures the observed model cache state, asset-read callback, and the actual ORT GPU device request/result where available. The asset callback cannot pause ORT; it is not a separate parser or graph optimisation trace. The diagnostic waits for a storage-write attempt before expensive boundaries it controls, including the call to the speech model after Kokoro has finished preparing the input and narrator. If storage is unavailable, the record remains visible in memory while the page survives. Checkpoints contain no briefing text, audio or exception messages. Normal benchmark timing uses no checkpoint writes or acknowledgements.

```sh
pnpm benchmark:build
pnpm run benchmark:preview --host 127.0.0.1 --port 4174 --strictPort
```

Open [http://127.0.0.1:4174/downlink/benchmark.html](http://127.0.0.1:4174/downlink/benchmark.html). For iPhone, use a trusted HTTPS origin for WebGPU and Cache Storage checks. Reuse the same scheme, host and port for warm runs; changing any of them creates a different cache origin.

### iPhone HTTPS with a Cloudflare Quick Tunnel

With [`cloudflared` installed](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) on your PATH, add `--tunnel` to the server command. Downlink does not install it for you.

```sh
pnpm run dev --tunnel
pnpm run preview --tunnel
pnpm run benchmark:preview --tunnel
```

Run only the command you need. For benchmark testing, run `pnpm benchmark:build` first and use **benchmark:preview**, not the dev server. After the launcher reports **Local URL** and **Remote URL**, open the remote HTTPS URL in Chrome on iPhone. It includes `/downlink/benchmark.html` for the benchmark. Tunnel-mode defaults are 5173 (dev), 4173 (preview) and 4174 (benchmark); add `--port 4184` or another unused port after `--tunnel` to override. Without `--tunnel`, normal Vite options and defaults apply.

The tunnel serves a loopback-only HTTP preview; Cloudflare supplies trusted HTTPS and the launcher allows that exact hostname for this Vite process only. The temporary URL is public to anyone who has it. Stop the launcher with Ctrl+C when finished.

To rebuild, leave the preview and tunnel running, run `pnpm benchmark:build` in another terminal, then refresh once it finishes. Keep the same tunnel hostname across warm and recovery checks to retain access to that origin's browser caches. Restarting the tunnel gives a new origin; it does not clear the old caches. For a warmed offline run, disconnect the iPhone, not the tunnel. Record the host type: the preview worker may require HTTP cache revalidation even when model assets are cached. A tunnel startup failure offline is not evidence of a model cache miss or a Pages result. Synthesis still runs on the device.

#### Manual tunnel fallback

With the built benchmark preview running on port 4174 over HTTP (leave the local TLS variables unset), run a Quick Tunnel in a second terminal:

```sh
cloudflared tunnel --url http://127.0.0.1:4174
```

Keep the tunnel running. Restart the preview with only the hostname printed by `cloudflared` on Vite's allowlist. For example, replace `example.trycloudflare.com` below with your assigned hostname, without the scheme or path:

```sh
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=example.trycloudflare.com \
  pnpm run benchmark:preview --host 127.0.0.1 --port 4174 --strictPort
```

Open `https://example.trycloudflare.com/downlink/benchmark.html` using your assigned host. Stop both terminal processes when finished.

### iPhone HTTPS on the local network

Alternatively, with a test certificate trusted by the phone and valid for the Mac's LAN hostname, set `DOWNLINK_BENCHMARK_TLS_KEY` and `DOWNLINK_BENCHMARK_TLS_CERT` to its key and certificate file paths, and replace `--host 127.0.0.1` with `--host 0.0.0.0` in the preview command. Open `https://<Mac-hostname>:4174/downlink/benchmark.html` on the same network. Neither preview method changes production hosting.

### Fixed public fixtures

The [fixture definitions](./benchmark/fixtures.js) are the source of truth. Counts include spaces and punctuation. Use this exact text, narrator ID and default synthesis speed for comparison runs.

- **Short compatibility check — 102 characters:** A short briefing for the final keyboard and audio playback check. This clip should last a few seconds.
- **Near-limit briefing — 342 characters:** Good morning. Here is your Downlink briefing. In Brisbane, gardeners are getting ready for the summer growing season. At the coast, volunteers have started their annual count of nesting shorebirds. And tonight, if the skies are clear, look west just after sunset for a chance to see Venus. Bring a light jacket if you plan to stay after dark.
- **Number-heavy briefing — 248 characters:** At 07:45 on 12 June 2026, bus 314 ran 8 minutes late. The rainfall gauge showed 12.75 millimetres. Of 1,204 survey responses, 63.5 percent supported option 2. Call 07 5550 0123 before 17:30 and quote reference 90817264. The last word is lighthouse.

### Owner screening: Chrome on iPhone first

The [four-narrator q8 WASM baseline](./benchmark-results/README.md#four-narrator-baseline-supplement--11-december-2026) is complete for the near-limit fixture. The Heart batch remains the primary historical reference. Onyx and Daniel were measured on a newer development worker than Heart and Isabella; both sets of exports report `0.1.2`, so use the recorded harness and worker asset hashes to distinguish the builds. No additional standalone owner WASM benchmarking is required before [#4](https://github.com/jortronQ/downlink/issues/4).

1. Record the iPhone model, iOS and Chrome versions in the **Device** field. Keep the phone in the foreground, note charging and Low Power Mode, and don't run another synthesis tab or capability probe during timing. Check the short fixture once on the unchanged production build; play it and confirm the ending.
2. Start with **short / Isabella / three repetitions**. If this is a clean test origin, label it **Cold assets, online**: only the first run can be cold, and only if the assets were not already cached. Cold testing is optional and may download the q8 weights once. Use a separate clean test origin or deliberately clear data for the test origin yourself only if needed; the harness never deletes browser data. If already warm, label it **Warm caches, online**.
3. On the same origin, leave **Start with a fresh worker** selected and rerun the same fixture. This tests a new worker with warm caches, then live-worker repeats. Next screen **near-limit / Heart** and **number-heavy / Isabella**, three repeats each. Uncheck **Start with a fresh worker** when you intend to reuse the model; test and note first voice use separately. Listen manually after each batch; the latest WAV is retained. Run a single repetition when checking a specific clip's ending or intelligibility.
4. Warm the chosen voice online, keep the page open, and disconnect (Airplane Mode with Wi-Fi off). Select **Warmed, offline**, turn off **Start with a fresh worker** and try a short batch. Separately, if checking restart and recovery, ask for a fresh worker and note exactly what was reloaded or restarted. If the worker never becomes ready, do not infer a model cache miss. Reconnect and retry on the same page to check recovery. This is not a guarantee of offline page loading.
5. Use **Check device capabilities** separately, when no timed batch is active, and copy the JSON for each batch after adding notes. The probe checks both page and dedicated module worker, obtains an adapter/device where available and verifies readback of one compute result. It uses no speech model. A pass does not establish Kokoro compatibility; WASM atomic validation and postable shared memory do not change the one-thread baseline.
6. After the first Chrome iPhone baseline, repeat the screen in **Safari on iPhone**, then desktop Chrome, Safari and Firefox. Record separate browser/OS versions, observed failures, audible truncation and gaps. Use five or more repetitions across batches when validating promising results. Retain the raw JSON locally and report owner-verified iPhone results separately from automated or desktop findings.

### Reading the results

- Compare fresh-worker and live-worker summaries separately; a cold first run and a live repeat are not equivalent. Report medians, min–max and sample counts. Worker startup is measured on the page; model preparation is the production worker's reported diagnostic, rounded to 0.1 s. Missing timings are not zero. Diagnostics preserve cache observations without interpreting an entry or missing Resource Timing as proof of delivery.
- Generation is the production worker's synthesis-and-WAV timer. RTF is generation divided by audio duration (lower is better); truncated speech can distort comparisons. **Submit to playable** ends at the browser's `canplay` event, not at actual playback. If readiness is withheld or a run is stopped, the harness records the completed phase metrics alongside an incomplete run. It stops the batch rather than retrying or silently dropping a failure.
- After the [input validation fix (#19)](https://github.com/jortronQ/downlink/issues/19), the original number-heavy fixture is a rejection regression case, not a timed synthesis comparison. The export records `inputTokens` and labels a rejection `input-validation` / `input-too-long`, with no generation time or RTF. Keep the original v0.1.2 evidence unchanged.
- JSON includes the requested settings, worker evidence, build asset names, dependency versions and browser hints. The fixed production worker configuration and its model-ready/reuse messages provide backend evidence, not operator-level placement. Export contains public fixtures and entered notes, not the WAV or unrelated briefing text; nothing is uploaded by the harness.
- Keep detailed profiling, GPU tracing and diagnostic experiments separate from comparison batches. Measure sustained runs in comparable power and foreground conditions; variance or a worker exit is not proof of thermal throttling or memory exhaustion.
- For experimental comparisons, pair candidates with same-session q8 WASM controls using the same fixture, narrator and cache state. All four historical near-limit batches slowed by about 14–17% from run 1 to run 3; thermal throttling is plausible, not confirmed. Alternate batch order, allow cooldowns, keep power conditions consistent and validate promising candidates with all four narrators.

## Deploy to GitHub Pages

The [Pages workflow](./.github/workflows/pages.yml) runs checks on pull requests without deploying. Do not push directly to protected `main`; follow the [issue and release workflow](#issue-and-release-workflow). Once an approved pull request is merged, the `main` workflow runs the checks, builds and uploads `dist`, and deploys it to Pages. Manually running **Check and deploy Downlink** on `main` also deploys, so only do that with explicit owner authorisation.

Check the deployment summary for the intended commit and verify the production site at [https://jortronq.github.io/downlink/](https://jortronq.github.io/downlink/).

## Speech implementation

The implementation follows the current [Kokoro.js docs](https://github.com/hexgrad/kokoro/tree/main/kokoro.js) and adapts the worker pattern from [Kokoro Web](https://huggingface.co/spaces/webml-community/kokoro-web). All narrators share the [Kokoro-82M-v1.0-ONNX model](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX). The default and fallback use single-threaded q8 WASM without requiring cross-origin isolation.

### Experimental desktop inference ([#5](https://github.com/jortronQ/downlink/issues/5))

The collapsed **Settings** disclosure offers **Compatibility** (default) and **Accelerated (experimental)**. There is no Automatic mode. Acceleration requires a secure context, positive macOS desktop client hints, no touch points, Web Locks and an Apple Metal 3 hardware adapter with at least 4 GB per-buffer and per-storage-binding limits. The worker independently checks the adapter it hands to ONNX Runtime. Unknown clients, Safari/Firefox clients without the required hints, and iOS (including desktop mode) stay on Compatibility. The client hint is a deliberate safety exception to feature detection: WebGPU capability alone did not predict compatibility on iPhone. These are conservative screening signals, not a measurement of available memory or a claim that every passing Mac has been verified. [#21](https://github.com/jortronQ/downlink/issues/21) tracks separately approved future mobile research.

The pinned fp32 model uses the locked runtime and default graph optimisation; mixed execution is permitted. The page does not load either model until generation. Before an uncached accelerated acquisition, the user can approve the approximately 326 MB weights, use Compatibility once, or cancel. A reported cache hit is not proof of availability: the cached-only worker disallows remote model fetches so eviction between consent checking and synthesis cannot silently cause the large download. Narrator cache keys and on-demand loading are shared.

The page keeps one worker and an immutable request snapshot. On a recoverable GPU failure it gives the worker a short opportunity to release resources, terminates it, and retries at most once with Compatibility. Cancellation and the token guard never cause fallback. Cache/offline failures do not permanently mark a GPU unstable. The previous audio, transcript and narrator metadata remain in place until playable replacement audio is ready.

A versioned local marker contains only an attempt ID and start time. An origin Web Lock prevents another tab taking ownership while that attempt is active; it does not limit the number of idle GPU sessions across tabs. Completion clears only its own marker. If the page finds an unresolved marker, it uses Compatibility until the user explicitly reselects acceleration. This opt-in acknowledges only the marker the page observed. If a different unresolved marker appears in the meantime, the app explains the interruption and requires a new opt-in. It neither diagnoses a browser crash nor automatically resumes lost work. If storage cannot be updated, the page does not start acceleration. The benchmark recovery page and tooling are separate from production.

See the [production desktop check and owner results](./benchmark-results/webgpu-production.md) for all-narrator coverage, matched Heart timings and the exact tested build. Owner verification on `index-IHqsCIB0.js` confirmed desktop consent and acquisition, accelerated generation and recovery, and Chrome on iPhone Compatibility generation, clip replacement and repeated VoiceOver rejection. Desktop Chrome VoiceOver did not announce the token-limit error on that build. The owner subsequently verified the numbered rejection in macOS and iPhone Chrome on `index-DkBbVyV0.js`; see the [targeted VoiceOver results](./benchmark-results/webgpu-production.md#targeted-voiceover-verification--variant-f). The independent [iPhone Safari retest](./benchmark-results/webgpu-production.md#independent-iphone-safari-owner-verification) also passed functional and VoiceOver checks on the same build; fresh-worker offline startup and full offline reload remained unavailable.

Treat live-worker offline generation, fresh-worker use of cached assets and offline page navigation as separate checks. The owner verified warmed offline generation on both platforms and fresh-worker offline reuse on desktop. On iPhone, cached narrators worked offline in a new worker that was started and warmed online; starting a fresh worker offline failed before readiness. Full offline page reload failed on both test setups and is not supported by this preview. Those failures do not establish a model cache miss. The [owner accepted the offline limits](./benchmark-results/webgpu-production.md#desktop-consent-modal-and-offline-disposition) for this scope; worker and page delivery remain open in [#8](https://github.com/jortronQ/downlink/issues/8).

The [desktop download confirmation check](./benchmark-results/webgpu-production.md#desktop-consent-modal-and-offline-disposition) passed for keyboard and pointer inertness, Escape focus restoration and retention of existing audio. [#4 closed under the narrowed comparison scope](./benchmark-results/screening-conclusion.md#final-disposition--19-december-2026), resolving the experimental prerequisite for #5 without changing Compatibility as the default or extending acceleration to mobile. Broader research remains deferred. The results do not authorise merging or releasing [PR #24](https://github.com/jortronQ/downlink/pull/24).

#### Owner verification

1. Build the production preview (not the benchmark). Record the Mac/GPU, macOS and browser versions. In a fresh desktop origin, expand **Settings** with the keyboard. Confirm Compatibility is selected. On the supported desktop, select **Accelerated**, then generate the short fixture. Confirm the 326 MB confirmation is announced. Confirm initial focus is on **Cancel**. Verify Tab/Shift+Tab and pointer interaction cannot reach the underlying document while the dialog is open; navigation into the browser toolbar is normal. Verify Escape and Cancel restore focus to **Generate audio**, and that **Use Compatibility this time** does not change the preference. The old clip must remain available. Approve the download only on an origin where you want the new model.
2. Test short and near-limit Heart clips and all four narrators on the same warm origin. Play each manually and listen through the ending. Check the narrator label, transcript, Media Session and playback focus when generating replacement audio. Compare matched Compatibility runs, keeping the voice, fixture and cache conditions the same. Check the log for the actual backends. Test the number-heavy fixture and successful retry without fallback or loss of the previous clip.
3. Check the accessibility of the status and failure messages. With a warmed worker, go offline and try a previously used voice. Test an offline restart separately and reconnect after missing-asset recovery; a live offline success does not establish offline page startup. For reload recovery, reload during an active accelerated attempt: expect Compatibility, an explanation and no automatic replay. Use explicit selection to retry. Do not deliberately exhaust GPU memory.

### Combined owner verification — Chrome on iPhone

1. Open the combined **production preview**, ideally on the same HTTPS origin as earlier verification. Record the build asset filenames, device, iOS and Chrome versions, and whether caches were warm. In portrait and landscape, check the approved lockup and light/dark appearance. Expand **Settings** with VoiceOver: **Compatibility** must be selected and **Accelerated** unavailable. Start no WebGPU diagnostic on this phone.
2. Confirm Isabella is the default. Generate and listen to the public short briefing with all four narrators. Test manual play/pause, seeking, skips and speed. Open the transcript and check the audio, narrator and words agree. During another generation, verify the old clip and its transcript remain usable until the replacement is ready, then verify all three update together without autoplay.
3. With audio playing, inspect the iOS Lock Screen and Control Centre. Check the Signal Tile and correct narrator after replacement. Pause, resume and check that playback controls remain available. Cancel a new generation and confirm the existing clip and artwork remain. On leaving the page, check that stale Downlink playback controls do not remain active.
4. With VoiceOver on and a clip ready, submit the public 248-character number-heavy fixture twice. The shortening message should be announced without rereading the textarea or moving focus; the old clip, transcript and metadata must remain. Replace the final sentence with “We end.”, resubmit and listen through the ending. Check that Compatibility is still in use.
5. Once voices are warmed, stay on the page, switch on Airplane Mode and turn Wi-Fi off. Generate and play with the warmed worker, check Signal Tile and metadata, then reconnect and generate again. Record offline restart separately if attempted; live-worker success is not evidence that an offline page reload works. Repeat Compatibility checks separately in Safari; neither browser result substitutes for the other.

### Narrator verification (v0.1.3)

The [narrator list](./src/narrators.js) is shared by the app, worker and benchmark. Isabella is the default; Heart, Onyx and Daniel are also available. Narrator data is requested only when that voice is used for synthesis. The original v0.1.2 benchmark evidence is unchanged; use all four narrators when validating new candidates for [#4](https://github.com/jortronQ/downlink/issues/4).

**Local production-build check (Electron 43.8.13 / Chromium 150.0.7871.250, arm64 macOS 26.6.2):** All four narrators generated audio. Onyx and Daniel played, appeared in Media Session metadata and populated their Cache Storage entries on first use. Both generated again under emulated offline conditions on first use in a fresh worker whose model had already been warmed. This does not establish offline page startup or iPhone listening quality.

**Owner-verified in Chrome on iPhone 13 ([#17](https://github.com/jortronQ/downlink/issues/17)):** Narrator switching, Media Session metadata, model reuse, cached offline generation, token-budget rejection, VoiceOver announcements and retry after editing all passed. Subjective listening quality was **good** for Isabella and Heart and **acceptable** for Onyx and Daniel. All four narrators are retained, with Isabella as the default.

Regression run sheet for **Chrome on iPhone**:

1. Open the production build online and confirm Isabella is selected. Generate and listen to the short fixture with all four narrators on the same page. Check intelligibility, the final words, and the narrator label. Where supported, check the narrator in Media Session controls.
2. Change the selection before generating again. The existing clip, transcript and narrator metadata should still describe the old generation. Generate with the new selection and confirm that all three update together. Check the **Diagnostic log** for model reuse, first-use narrator cache entries and live narrator reuse when switching back. Cache presence is not proof of delivery.
3. Once each narrator has generated online, stay on the page, enable Airplane Mode and turn Wi-Fi off. Generate again with each narrator to verify live-worker offline use. To check persistent narrator caching separately, reconnect, reload the same origin and generate with Isabella only. Disconnect again, then select Onyx and Daniel for their first use in this worker. Record whether both generate from their cached voice data. A failure before worker-ready does not establish a narrator cache miss.
4. With each new narrator, submit the number-heavy fixture. Expect rejection with the previous clip preserved; then replace the final sentence with “We end.” and confirm the retry plays to the end. Check that the benchmark preview offers all four narrators. Record the device and browser versions and report any failures in #17.

### Speech input validation

The 350-character limit is unchanged. On submit, Kokoro.js 1.2.1 still does its own normalisation and narrator-specific phonemisation. The worker guards the instance's publicly declared tokenizer so it encodes without truncation and checks the actual `input_ids` length, including special tokens. The budget is the lower of the tokenizer limit and the 512 positions verified in the locked v1.0 q8 ONNX encoder. Accepted input uses the same prepared tensor for synthesis, not a second preprocessing pass. Tests verify the locked `generate()` call path with the real tokenizer and phonemiser; recheck that contract and the model limit when updating either dependency or graph.

**Owner-verified in Chrome on iPhone 13 ([#19](https://github.com/jortronQ/downlink/issues/19)):** All functional and VoiceOver retests passed, including over-budget rejection, preservation of the previous clip, generation at the token limit and announcement of repeated rejections without rereading the textarea. The validation path keeps focus and the **Generate audio** label stable and uses a persistent, assertive, atomic field region rather than a second live status message, following [ARIA19](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA19).

For the VoiceOver retest, generate a short clip, then paste the [248-character number-heavy fixture](./benchmark/fixtures.js). Activate **Generate audio** and check that VoiceOver reads the shortening message without jumping to or rereading the textarea. Activate **Generate audio** again without editing and check that the same error is announced. Return to the editor, replace the final sentence with “We end.” and retry. The invalid state should clear, and the new clip should include the ending. The diagnostic log should show a 531-token rejection and a 512-token acceptance. Benchmark JSON should identify the rejection as `input-validation`, not an inference failure.

## Cache and performance diagnostics (v0.1.1)

Expand **Diagnostic log** after selecting **Generate audio**. The log separates worker startup, model preparation and audio generation. It also reports WebAssembly API and SIMD validation and WebGPU API exposure. Exposure alone does not establish acceleration; the model-ready entry identifies the worker's selected configuration. Compatibility uses q8 with single-threaded WASM.

| Asset                                                          | Source on a cold load                                                                          | What may be reused                                                                                                                                                                                   |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| q8 model weights, model config, tokeniser and tokeniser config | Hugging Face model repository (and its asset redirects)                                        | Transformers.js 3.8.1 checks the origin's `transformers-cache` Cache Storage before fetching; browser HTTP caching may also apply. An initialised model and tokeniser are reused in the live worker. |
| Narrator voice data                                            | Separate public Hugging Face voice files, fetched on first use of each voice                   | Kokoro.js 1.2.1 keeps loaded voices in worker memory and checks the separate `kokoro-voices` Cache Storage before fetching.                                                                          |
| App and speech worker scripts                                  | Same-origin Pages assets, including the worker bundle with bundled dependencies and phonemiser | Browser HTTP cache only. They are not stored in either model cache.                                                                                                                                  |
| ONNX Runtime ES module and WASM binary                         | Two separate same-origin Pages assets, from the locked Transformers.js release                 | Browser HTTP cache and the initialised runtime in the live worker, not the model Cache Storage.                                                                                                      |

- **Cache Storage** checks show which known entries are present before and after preparation (and around first use of a voice). An entry is not proof it was used, is valid, or will survive a restart. “Not found” applies only to the named store, not the HTTP cache. Storage access can be denied and browsers can evict entries.
- Transformers.js uses the same progress callbacks for cache reads and network responses. Downlink measures each required asset read and reports the total time to finish those reads, the overall preparation time and the remaining initialisation time after the last read. Reads are concurrent and initialisation can overlap them. The remainder is not the complete ONNX initialisation time.
- When [Resource Timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceResourceTiming) exposes delivery details, the log distinguishes browser cache delivery from observed network activity and shows request time and, if exposed, the response transfer window. Network activity can include HTTP revalidation; the response interval is not necessarily a full download. Cross-origin restrictions, browser support and missing entries (including worker or runtime script loads) can prevent attribution. No timing entry, or a zero transfer size alone, does not prove a cache hit.
- Generation time includes text processing, any first-use narrator load, inference and WAV encoding. Kokoro does not expose separate timings for these steps; a first-use narrator failure may not be distinguishable from a synthesis failure. Real-time factor is generation time divided by audio duration (lower is faster; 1× is real time).
- The browser's online/offline flag is only a hint. A failure before the worker-ready signal can be in script loading or module evaluation; it does not show that model retrieval was attempted or that memory ran out.

See the [Transformers.js environment options](https://huggingface.co/docs/transformers.js/v3.8.1/en/api/env) and the [Cache Storage API](https://developer.mozilla.org/en-US/docs/Web/API/CacheStorage) for the underlying cache controls. Downlink does not install a service worker. Cold startup may still require network access to Pages for the app, worker or runtime, and to Hugging Face for speech assets not locally available.

## v0.1 initial acceptance results

**Production GitHub Pages · Chrome on iOS · owner-verified.** Browser and iOS version numbers were not recorded. Safari on iOS and production Pages testing in desktop Chrome, Safari and Firefox are still pending. Local desktop Chrome production smoke tests passed during initial development.

- [x] Load the production Pages site in Chrome on iOS.
- [x] Generate intelligible audio of good quality with both Isabella and Heart. The module worker and WASM inference ran successfully.
- [x] Play, pause, resume and seek using the native player. Audio plays in silent mode and continues when the screen is locked or when switching browser tabs.
- [x] Reuse the loaded model on subsequent requests. With the same narrator and no page reload, generation ran offline after initialisation: 42.3 s online and 43.6 s offline for 18.2 s of audio. The log reported “Reusing loaded Kokoro model” and there were no generation errors.
- An initial cold attempt after restarting Chrome, loading the page and enabling Airplane Mode failed with “Speech worker stopped unexpectedly”, before any model events. This did not establish a model cache miss; see the [v0.1.1 cache verification](#v011-cache-verification) below.

Outstanding coverage is tracked in the [assistive technology](https://github.com/jortronQ/downlink/issues/6), [playback and system media controls](https://github.com/jortronQ/downlink/issues/7) and [cache recovery and privacy](https://github.com/jortronQ/downlink/issues/8) issues.

**Performance baseline (Heart, q8, WASM):** Across three tests, generation averaged **43.5 s** for **18.2 s** of audio, a real-time factor of **about 2.39×**. One run reported approximately **6 s** of model preparation and **44.6 s** of generation (about **2.45×**). The preparation time was not verified as network download time.

## v0.1.1 cache verification

**Local v0.1.1 production-build check (Chromium 150.0.7871.250 in Electron, macOS 26.6.2):** Warm offline generation succeeded. After a page reload, emulated offline startup failed before the worker became ready. Reconnecting and retrying on the same page successfully started a new worker, found all four model entries and the Isabella entry already in Cache Storage, and generated audio. This verifies retention across a reload in that browser session, not across a process restart or on GitHub Pages.

**Production v0.1.1 acceptance results (GitHub Pages · Chrome on iOS · owner-verified):** Browser and OS versions were not supplied.

- Persistent model and narrator caching worked in the tested Chrome session.
- The speech worker and model initialised offline, and both Heart and Isabella generated audio offline.
- Subsequent requests reused the model in the live worker. Cache and performance diagnostics were accurate.
- WebAssembly SIMD was validated. The WebGPU API was detected, but GPU inference was not tested.
- q8 WASM generation still took about 2.4 seconds per second of audio (a real-time factor of about 2.4×).

### Verify caching on iOS

1. In a normal Chrome session, open the production Pages URL with a working connection. Record the iOS and browser versions. Generate with both voices to warm their caches, and record the **Diagnostic log** entries for model files, narrator data, worker and runtime. Where browser inspection is available, compare the named Cache Storage entries and network requests.
2. Close the Downlink tab and fully quit Chrome. Reopen it, then load the production page online **without generating**. Enable Airplane Mode and confirm Wi-Fi is off. Select **Generate audio**. Record whether a new worker becomes ready, whether each model asset is present before preparation, and where the first failure occurs, if any. Repeat with the other voice if the first run succeeds. A successful first generation in this new worker demonstrates cold inference after restart in that session, not guaranteed offline site loading or cache retention.
3. If the worker never becomes ready, the test has not established whether the model files survived. Reconnect and retry in the same page to check recovery. If needed, repeat the restart and generate online first to inspect which Cache Storage entries are already present before any reads.
4. Separately, warm the model and selected voice online and disconnect **without** closing or reloading the page. Generate again with the same voice and text: this tests live-worker reuse, not persistence. Repeat the tests separately in Safari on iOS and, where available, with storage restricted.

## v0.1.2 playback verification

**Local production-build smoke check (Chromium 150.0.7871.250 in Electron, macOS 26.6.2):** Generated audio with both narrators. Verified play, pause, replay after completion, skip boundaries, keyboard seeking and its accessible value, 1.75× speed retention across clip replacement, and in-page Media Session metadata and playback state. At a 320 CSS-pixel viewport in both colour schemes, the page did not scroll horizontally and the player controls measured at least 44 × 44 CSS pixels. This does not verify system media controls, VoiceOver, or any of the target browsers on their own.

Use the production artefact under `/downlink/` on a static host (the local Vite preview is fine for desktop smoke checks). Use the full sample or another briefing that generates more than 15 seconds of audio. Record the browser and OS versions and results separately for Chrome on iOS, Safari on iOS, and desktop Chrome, Safari and Firefox.

Media Session integration is optional at runtime. In-page metadata and background playback do not verify the iPhone Lock Screen or Control Centre controls. Track those checks in the [playback verification issue](https://github.com/jortronQ/downlink/issues/7). The app does not save playback speed or audio across reloads.

### Media Session artwork

**Local production build · Chromium 150.0.7871.250 in Electron 43.8.13 · macOS 26.6.2:** Both Isabella and Heart generated and played a short briefing. Replacing the clip changed the narrator in Media Session and retained the same three same-origin Signal Tile PNG URLs under `/downlink/`. All sizes decoded online. A playback decode error cleared the clip and its metadata.

With the page open and the artwork warmed, emulated offline playback still worked. Normal artwork requests failed offline because Vite preview's `no-cache` response requires revalidation. Explicitly requesting cached responses recovered all three sizes, while uncached URLs failed. This confirms cached bytes were present, not that a system player will reuse them. Downlink does not install a service worker or guarantee offline artwork.

**Owner verification · Chrome on iPhone:** The owner completed branding verification. During VoiceOver testing, VoiceOver Recognition caused the apparent duplicate “Downlink” announcement and interpreted the symbol as a star. With Recognition disabled, VoiceOver announced the accessible name correctly. No markup change was required. The iPhone model and the iOS and Chrome versions were not supplied with this result.

#### Integrated owner verification — 12 December 2026

**Chrome on iPhone · production preview of the resolved [PR #20](https://github.com/jortronQ/downlink/pull/20) build, integrating milestone revision `c6f0bb9`.** All checks passed; no integration regressions were found. Device and browser versions were not confirmed for this run.

- The production preview opened in the expected initial state, with Isabella selected. Branding rendered correctly in light and dark modes and in portrait and landscape.
- Heart, Isabella, Onyx and Daniel each generated complete, intelligible audio. In-app playback, seeking, skipping and speed changes worked. Playback, Signal Tile and narrator metadata appeared correctly on the Lock Screen and in Control Centre.
- Changing narrator selection preserved the existing clip, narrator metadata and transcript. Replacing the clip updated all three together. Over-budget input was rejected on repeated attempts without losing the previous audio, and a shortened retry succeeded.
- VoiceOver checks passed for branding, navigation, character count, narrator selection, validation announcements, recovery and playback controls.
- With the app open and the warmed worker still running, all four narrators generated and played offline. Signal Tile was available before and after replacing audio, and narrator metadata and transcripts updated correctly. Online generation resumed upon reconnecting without a reload. Fresh offline application startup was not tested.

For further device checks, including Safari, use the production build and record each browser separately. Play a briefing, inspect both the Lock Screen and Control Centre, replace the clip with the other narrator, and confirm the title and narrator update while the cover stays the same. With the app still open, disconnect after displaying the artwork and check whether those surfaces retain it and playback still works. Record the browser and iOS versions and any artwork differences in [#7](https://github.com/jortronQ/downlink/issues/7) and [#18](https://github.com/jortronQ/downlink/issues/18).

## v0.1.2 accessibility refinements

These refinements were developed under the internal label `v0.1.2.1` and shipped in the `v0.1.2` prerelease, not as a separate release.

| Finding | Remediation                                                                                                                                                                                                                                                                                                                |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01     | The Listening Deck has a collapsible transcript for the audio's submitted text, independent of later edits to the draft. In v0.1.2, starting another generation cleared the previous audio and transcript together. With the v0.1.3 input guard, a validation rejection leaves the previous clip and transcript available. |
| A02     | A fatal playback error clears the unusable clip and transcript and explains how to try again. Focus returns to **Generate audio** if the error disables the focused player control or hides the focused native audio control, transcript disclosure or an element within the transcript. Focus elsewhere stays put.        |
| A03     | The briefing text field's description includes the current character count and limit. The count is not a live region.                                                                                                                                                                                                      |
| A04     | The seek slider's accessible value includes fractional seconds (to hundredths where needed) and identifies the clip endpoint. Visible playback times remain in whole seconds.                                                                                                                                              |

**Local production-build browser check (Chromium 150.0.7871.250 in Electron 43.8.13, macOS 26.6.2):** Using 0.42 s and 2.37 s WAV fixtures in place of speech synthesis, verified transcript disclosure with the keyboard, draft edits, successful and failed replacement, conditional focus recovery, the count description association, fractional seeking and playback completion. This check did not use assistive technology.

**A02 follow-up in the same browser:** A MediaSource fixture triggered trusted decode and network errors without replacing the audio source. Focus recovered from the transcript disclosure, a focusable transcript descendant and each custom player control. The native audio fallback recovered from a trusted decode error. Focus stayed in the editor and on **Diagnostic log** when those were active, and the audio and transcript cleared together.

Track outstanding manual checks in the [assistive technology verification issue](https://github.com/jortronQ/downlink/issues/6). These fixes and local browser results do not establish WCAG 2.2 AA conformance.
