# Downlink v0.1.3 — Chrome on iPhone screening

Owner-run on 6 December 2026. This is the initial screening for [#3](https://github.com/jortronQ/downlink/issues/3) and target-device evidence for [#2](https://github.com/jortronQ/downlink/issues/2), not a release benchmark. **Use test 04, warm Heart near-limit, as the primary performance reference.** Do not pool different fixtures, narrators or worker states.

## Reproduce the setup

- **Device:** iPhone 13, iOS 27.2.1 (24B156), Chrome 158.0.8127.86, as reported by the owner. The page was visible at the start and end of each batch; charging and Low Power Mode were not recorded. Test 07 includes an owner note that the phone felt warm.
- **Build:** local static benchmark via a Cloudflare Quick Tunnel, using the unchanged Downlink **v0.1.2** production speech worker. Harness `benchmark-Z36dTBv2.js`; worker `speech-worker-CYZ_nNpe.js`. The exported model ID was `onnx-community/Kokoro-82M-v1.0-ONNX` at `main`; the exports do not identify a resolved model revision.
- **Settings:** q8 WASM, one thread, Kokoro synthesis speed 1. Kokoro.js and phonemizer 1.2.1, Transformers.js 3.8.1, browser ONNX Runtime `1.22.0-dev.20250409-89f8206ba4`. The capability probe does not change the synthesis backend.
- **Fixtures:** exact public text and character counts are preserved in each JSON export and in the [fixture definitions](../benchmark/fixtures.js): short (102), near-limit (342) and number-heavy (248). See the [owner procedure](../DEVELOPMENT.md#speech-benchmark-v013) for serving, cache setup and offline checks.
- **Validation:** all eight JSON exports parsed; configuration and fixture text/counts matched, and run counts, RTF, medians and ranges were recomputed from the individual records and agreed with the exports. Keep the raw exports beside this report. Time is in seconds below, with RTF rounded to three decimals. RTF is generation divided by audio duration, not submit-to-playable divided by duration. Generation includes text processing, any first narrator retrieval, ONNX execution and WAV encoding. Missing timings are shown as —, not zero.

## Individual runs

**13 of 14 attempts reached browser-reported playable audio.** One of those, test 07, was audibly truncated according to the owner. A technical completion is not proof of complete speech, and the remaining exports do not provide individual listening sign-offs.

| Test and raw export                    | Run | Fixture / narrator / state                             | Worker startup | Model prep | Generation |  Audio |   RTF | Submit to playable | Outcome                                                    |
| -------------------------------------- | --: | ------------------------------------------------------ | -------------: | ---------: | ---------: | -----: | ----: | -----------------: | ---------------------------------------------------------- |
| [02](./02-cold-heart-short.json)       |   1 | Short / Heart / fresh, cold assets                     |          0.787 |       20.0 |     16.060 |  6.575 | 2.443 |             37.190 | Playable                                                   |
| [03](./03-warm-heart-short.json)       |   1 | Short / Heart / live, online                           |              — |          — |     14.248 |  6.575 | 2.167 |             14.346 | Playable                                                   |
| [03](./03-warm-heart-short.json)       |   2 | Short / Heart / live, online                           |              — |          — |     15.087 |  6.575 | 2.295 |             15.136 | Playable                                                   |
| [03](./03-warm-heart-short.json)       |   3 | Short / Heart / live, online                           |              — |          — |     15.404 |  6.575 | 2.343 |             15.454 | Playable                                                   |
| [04](./04-warm-heart-standard.json)    |   1 | Near-limit / Heart / live, online                      |              — |          — |     50.253 | 21.100 | 2.382 |             50.534 | Playable                                                   |
| [04](./04-warm-heart-standard.json)    |   2 | Near-limit / Heart / live, online                      |              — |          — |     53.057 | 21.100 | 2.515 |             53.840 | Playable                                                   |
| [04](./04-warm-heart-standard.json)    |   3 | Near-limit / Heart / live, online                      |              — |          — |     57.103 | 21.100 | 2.706 |             57.168 | Playable                                                   |
| [05](./05-warm-isabella-standard.json) |   1 | Near-limit / Isabella / live, first narrator retrieval |              — |          — |     46.209 | 19.575 | 2.361 |             46.294 | Playable                                                   |
| [05](./05-warm-isabella-standard.json) |   2 | Near-limit / Isabella / live, online                   |              — |          — |     48.230 | 19.575 | 2.464 |             48.284 | Playable                                                   |
| [05](./05-warm-isabella-standard.json) |   3 | Near-limit / Isabella / live, online                   |              — |          — |     53.941 | 19.575 | 2.756 |             54.002 | Playable                                                   |
| [06](./06-fresh-cached-heart.json)     |   1 | Near-limit / Heart / fresh, cached assets              |          1.244 |        2.7 |     52.082 | 21.100 | 2.468 |             56.544 | Playable                                                   |
| [07](./07-numbers-heart.json)          |   1 | Number-heavy / Heart / live, online                    |              — |          — |     60.628 | 25.350 | 2.392 |             60.887 | Playable; cut off on “last”                                |
| [08](./08-offline-live-heart.json)     |   1 | Near-limit / Heart / live, offline                     |              — |          — |     49.776 | 21.100 | 2.359 |             49.912 | Playable                                                   |
| [09](./09-offline-fresh-isabella.json) |   1 | Near-limit / Isabella / fresh, offline                 |              — |          — |          — |      — |     — |                  — | `worker-startup` / `worker-error` before model preparation |

## Repeated-run summary

Values are median (min–max). Each batch below had three technical completions. Single samples remain separate in the run table above.

| Test                                                              |             Generation (s) |                  Audio (s) |                     RTF |     Submit to playable (s) |
| ----------------------------------------------------------------- | -------------------------: | -------------------------: | ----------------------: | -------------------------: |
| 03 — Heart short, live                                            |     15.087 (14.248–15.404) |        6.575 (6.575–6.575) |     2.295 (2.167–2.343) |     15.136 (14.346–15.454) |
| **04 — Heart near-limit, live (primary)**                         | **53.057 (50.253–57.103)** | **21.100 (21.100–21.100)** | **2.515 (2.382–2.706)** | **53.840 (50.534–57.168)** |
| 05 — Isabella near-limit, live, includes first narrator retrieval |     48.230 (46.209–53.941) |     19.575 (19.575–19.575) |     2.464 (2.361–2.756) |     48.284 (46.294–54.002) |

### Sustained performance

Heart near-limit rose from 50.253 to 57.103 s (**+13.6%**) across three consecutive runs; Isabella rose from 46.209 to 53.941 s (**+16.7%**), despite first-use voice retrieval being included only in the first run. Audio duration stayed constant within each batch. The phone felt warm during test 07; temperature, clocks and power draw were not measured. Thermal throttling is a **hypothesis**, not a diagnosis. Pair each experimental batch with the same-fixture, same-narrator q8 WASM control, alternate order across batches, allow cooldowns, keep power/visibility conditions consistent, and report sustained runs and run order as well as medians. Screen with three repeats, then use five or more for promising configurations.

### Cache and offline observations

- **02:** Required model entries and Heart were not found in their named stores before first use and were present afterwards. Model preparation took 20.0 s; required reads finished by 9.7 s. The 10.3 s remaining is not total runtime initialisation. Worker and runtime network activity was observed; these readings do not establish full model download time.
- **06:** Required model entries and Heart were already present. Reads finished by 0.1 s; model preparation took 2.7 s. Diagnostics still recorded worker-script and binary network activity, which may include revalidation. Test 06 is not an offline or live-worker result.
- **08 vs 09:** Test 08 reused the live worker/model/narrator offline. Test 09 started a new worker on the already-open page, with an offline hint and no worker-ready signal, startup duration or model diagnostics. It was not an offline navigation or app restart test. This is evidence of a pre-ready startup failure, **not a model cache miss**; load and module-evaluation failures are indistinguishable in that export.
- **Header comparison (7 December):** Measured directly on the local Vite 7.3.8 preview, the worker and runtime WASM returned weak ETags and `Cache-Control: no-cache`. The matching GitHub Pages paths returned `Cache-Control: max-age=600`, ETags and `Expires`. Browser revalidation when disconnected is a plausible explanation for the difference. The Quick Tunnel's device-observed headers, worker request and browser cache decision were not recorded on 6 December. Edge caching cannot satisfy a request from a disconnected device; a new tunnel hostname also uses a different origin. Neither Cloudflare nor the browser's worker cache is confirmed as the cause. See [HTTP caching semantics](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.4) and [Cloudflare cache response statuses](https://developers.cloudflare.com/cache/concepts/cache-responses/).
- **Follow-up for [#8](https://github.com/jortronQ/downlink/issues/8):** Capture online GET/conditional request status, `Cache-Control`, ETag, `Age`, `CF-Cache-Status` where present, and worker/module/WASM delivery on the same iPhone. Compare tunnel, trusted LAN HTTPS and Pages with matched fresh and live worker cases and repeat after reconnecting. Record whether the worker became ready before inspecting model cache. No service worker or hosting change is needed for that comparison.

### Capability probe and remaining coverage

The exports carry one capability probe from 08:55:43 UTC, not eight independent probes. Both the page and dedicated module worker obtained a WebGPU adapter and device with `shader-f16` and verified a compute dispatch by reading back its expected value. The environment was a secure context; WASM SIMD and atomic instruction validation passed, but `SharedArrayBuffer`, postable shared memory and cross-origin isolation were unavailable. This establishes **capability**, not Kokoro graph compatibility, performance or audio quality on iPhone.

Chrome-on-iPhone initial screening is complete. Detailed on-device phase profiling, Safari on iPhone and standalone desktop browser coverage are still open, as is validation of any eventual candidate. The prior Electron phase timings are desktop evidence only. Keep q8 single-threaded WASM as the control and fallback.

## Silent truncation: evidence and proposed remediation

Tracked in [#19](https://github.com/jortronQ/downlink/issues/19), related to future chunking in [#9](https://github.com/jortronQ/downlink/issues/9). In a separate desktop probe, the exact hashed worker bundle used its bundled Kokoro normaliser, eSpeak phonemisation and Transformers tokenizer with matching locally cached assets and external fetch disabled. To reproduce the diagnostic, pass the public test 07 fixture through the same narrator-language preprocessing and compare the input tensor lengths and decoded tails with `truncation: false` and `truncation: true`. Do not run those over-budget tokens through the model.

- The 248-character text includes times, dates, decimals, a phone number and a reference number. Normalisation and speech expansion change the input size independently of the character limit. The observed phoneme sequence still contained the distinctive final sentence.
- Both American and British preprocessing produced **531 tokens before truncation and 512 with it**, counting special tokens. The untruncated token stream retained “word is lighthouse”; Kokoro's truncated stream did not. The cached tokenizer reported a 512-token maximum. The cached q8 ONNX graph (`model_quantized.onnx`, ETag `72db5d760d8920a2fbd09b5a5b109b29c71c5e525956e6166025d1146c851e15`) has an encoder position-embedding table with shape `[512, 128]`, consistent with the [upstream Kokoro context check](https://github.com/hexgrad/kokoro/blob/main/kokoro/model.py). Kokoro calls the tokenizer with truncation enabled; the locked [Transformers tokenizer](https://github.com/huggingface/transformers.js/blob/3.8.1/src/tokenizers.js) trims excess input before the model sees it.
- This verifies a **pre-inference loss in the matching desktop pipeline**, and strongly explains the iPhone's audible cutoff. The iPhone WAV was not captured. For a target-device repro, compare the complete generated WAV and its final words against native playback and a shorter control before treating the original playback path as independently verified.

**Proposed fix, not implemented:** Check the effective token budget inside the worker, using the same normalisation, narrator phonemisation and tokenizer as generation, including special tokens. For supported input, reuse the checked IDs for inference if the locked API permits it without changing synthesis behaviour. For over-budget input, return a distinct error before ONNX execution, announce it accessibly, preserve the editable briefing, and publish neither partial audio nor a misleading transcript. Keep the current character limit and avoid copying library preprocessing into an independent approximation. Verify exact-limit and over-limit cases, numeric/punctuation-heavy inputs and the fixture's ending in both English variants. Sentence-aware token-bounded chunking belongs in #9.

## Four-narrator baseline supplement — 11 December 2026

The owner ran two more batches on iPhone 13, iOS 27.2.1 (24B156), Chrome 158.0.8127.86: Onyx at 08:37:56 UTC and Daniel at 08:41:59 UTC. Both used the same public 342-character near-limit fixture as tests 04 and 05, with the page visible and online at the start and end. All six runs reused the live worker and loaded model and reached playable audio; none failed or were incomplete. These timings do not constitute per-run listening checks or detailed phase profiling.

Both exports identify the application as `0.1.2`, but their matching asset hashes distinguish the newer development worker and benchmark from the original tests: `speech-worker-1yqAw3eH.js` and `benchmark-BvJWheRf.js`, versus `speech-worker-CYZ_nNpe.js` and `benchmark-Z36dTBv2.js` in tests 02–09. The raw version fields are preserved. Both new exports have matching dependency versions (listed above) and requested settings: q8 WASM, one thread, synthesis speed 1, and `onnx-community/Kokoro-82M-v1.0-ONNX` at requested revision `main`. The worker reports model reuse in the q8 WASM configuration, not an operator-level trace; the exports do not resolve the model revision.

### Individual runs

| Test and raw export                           | Run | Generation (s) | Audio (s) |   RTF | Submit to playable (s) | Tokens / limit |
| --------------------------------------------- | --: | -------------: | --------: | ----: | ---------------------: | -------------: |
| [10 — Onyx](./10-warm-onyx-standard.json)     |   1 |         41.757 |    17.525 | 2.383 |                 41.868 |      357 / 512 |
| [10 — Onyx](./10-warm-onyx-standard.json)     |   2 |         44.701 |    17.525 | 2.551 |                 46.221 |      357 / 512 |
| [10 — Onyx](./10-warm-onyx-standard.json)     |   3 |         48.681 |    17.525 | 2.778 |                 48.754 |      357 / 512 |
| [11 — Daniel](./11-warm-daniel-standard.json) |   1 |         43.233 |    17.850 | 2.422 |                 43.412 |      351 / 512 |
| [11 — Daniel](./11-warm-daniel-standard.json) |   2 |         44.999 |    17.850 | 2.521 |                 45.066 |      351 / 512 |
| [11 — Daniel](./11-warm-daniel-standard.json) |   3 |         49.629 |    17.850 | 2.780 |                 49.696 |      351 / 512 |

Onyx reused live narrator data in all three runs. Daniel's first run missed the named narrator Cache Storage entry and recorded a **1.4 s** asset request of unknown delivery source within generation (not a verified network download). The entry was present afterwards and runs 2–3 reused the narrator in the live worker. Both batches had a warm model, but not the same initial narrator state.

### Near-limit summary and experimental controls

Values are median (min–max) for three completed runs per narrator. The last column is the increase in generation time from the first to the third run. Tests 04 and 05 did not export token counts; their individual runs are listed above.

| Test / narrator                  |         Generation (s) |              Audio (s) |                 RTF | Submit to playable (s) | Run 1 → 3 |
| -------------------------------- | ---------------------: | ---------------------: | ------------------: | ---------------------: | --------: |
| 04 — Heart (historical; primary) | 53.057 (50.253–57.103) | 21.100 (21.100–21.100) | 2.515 (2.382–2.706) | 53.840 (50.534–57.168) |    +13.6% |
| 05 — Isabella (historical)       | 48.230 (46.209–53.941) | 19.575 (19.575–19.575) | 2.464 (2.361–2.756) | 48.284 (46.294–54.002) |    +16.7% |
| 10 — Onyx                        | 44.701 (41.757–48.681) | 17.525 (17.525–17.525) | 2.551 (2.383–2.778) | 46.221 (41.868–48.754) |    +16.6% |
| 11 — Daniel                      | 44.999 (43.233–49.629) | 17.850 (17.850–17.850) | 2.521 (2.422–2.780) | 45.066 (43.412–49.696) |    +14.8% |

Generation grew progressively slower across all four three-run batches, while audio duration stayed fixed within each batch. Thermal throttling is plausible, not confirmed: the owner noted warmth in historical test 07, but the exports do not establish temperature, clocks or power state. The December 6 and 11 runs are historical baselines from different builds and dates, not controlled same-session comparisons. Even tests 10 and 11 differed in voice and initial narrator cache state. Do not use cross-narrator timing differences to claim a speedup.

No additional standalone owner WASM runs are needed to begin [#4](https://github.com/jortronQ/downlink/issues/4). Keep warm Heart near-limit as the primary historical screening reference, and run paired same-session q8 WASM controls for each candidate with matching fixture, narrator, model/narrator warm state and power conditions. Alternate batch order, allow cooldowns and measure sustained generation. Validate promising candidates with all four narrators. Detailed on-device phase profiling, Safari and standalone desktop coverage, and final candidate validation remain outstanding.
