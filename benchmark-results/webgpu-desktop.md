# Desktop WebGPU screening (#4)

## Compatibility and method

The locked stack is Kokoro.js 1.2.1, Transformers.js 3.8.1 and ORT Web JSEP `1.22.0-dev.20250409-89f8206ba4`. The benchmark uses the same speech worker logic, runtime pair, Kokoro synthesis and 512-token guard as production. The WebGPU entry instead uses Transformers’ typed model/tokenizer loaders and Kokoro’s public constructor because Kokoro’s convenience loader does not forward a revision or session options. The production entry still uses q8 WASM with one thread, and no alternative weights are bundled.

| Configuration | ONNX asset                  | Published bytes | Initial status                                                         |
| ------------- | --------------------------- | --------------: | ---------------------------------------------------------------------- |
| q8 WASM       | `onnx/model_quantized.onnx` |      92,361,116 | Production control; follows `main`                                     |
| fp32 WebGPU   | `onnx/model.onnx`           |     325,532,232 | First candidate                                                        |
| fp16 WebGPU   | `onnx/model_fp16.onnx`      |     163,234,740 | Conditional; requires `shader-f16` and separate graph/audio validation |

The candidate assets come from the [pinned Kokoro snapshot](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/tree/1939ad2a8e416c0acfeecc08a694d14ef25f2231/onnx), which includes the corrected tokenizer. The published fp32 SHA-256 is `8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb`; fp16 is `ba4527a874b42b21e35f468c10d326fdff3c7fc8cac1f85e9eb6c0dfc35c334a`. The production control leaves its revision unchanged. Kokoro’s narrator loader independently uses its existing voice URL; it is not pinned by the model revision. Published weight sizes are neither measured transfer nor peak memory: cached bytes, parser buffers, GPU allocations and intermediate tensors are separate costs.

The [locked operator table](https://github.com/microsoft/onnxruntime/blob/89f8206ba4f1c22c39e0297fb55272e8ce8cd7d0/js/web/docs/webgpu-operators.md) is not placement evidence. Some operators have type or attribute constraints, and [ORT #23403](https://github.com/microsoft/onnxruntime/issues/23403) documents historical Kokoro STFT CPU execution and distorted fp16 output. The earlier q8 WebGPU probe in [#2](https://github.com/jortronQ/downlink/issues/2#issuecomment-7454014899) actually dispatched kernels but produced 225 samples outside ±1 and a peak of 10.56; it is excluded, not treated as a speed candidate.

- **Trace:** Run Heart/short once in a new worker with JSEP GPU kernel profiling. A kernel event during synthesis proves model GPU work; no event is inconclusive, especially without timestamp queries. Do not compare trace timings.
- **Strict:** Run separately with [ORT CPU placement rejection](https://github.com/microsoft/onnxruntime/blob/89f8206ba4f1c22c39e0297fb55272e8ce8cd7d0/onnxruntime/core/session/inference_session.cc#L1931-L1960). A CPU-assignment failure identifies mixed placement in the graph checked by ORT, not a quality failure by itself.
- **Timing:** Request WebGPU only, with implicit ORT CPU graph partitioning explicitly allowed in this mode. The harness never retries on WASM. Ordinary timing has no trace and does not prove GPU execution on its own.
- **Quality gate:** Use native audio readiness and inspect float32 WAV samples for finite data, peak, excursions beyond ±1, near-full-scale samples, RMS and silence. Compare duration and accepted token counts for matched inputs. Confirm intelligibility, completeness and the final sentence by listening; waveform similarity or successful decoding does not prove correct words. Test the original number-heavy fixture as a rejection case, not as successful speech.
- **Comparison:** Use Heart at speed 1 with identical fixtures; note cold assets, warm-cache fresh workers and live workers separately. Warm each voice/model before the three-repeat live comparison, keep only one live model at a time and compare generation, RTF and submit-to-playable. A median generation reduction of at least 20% with no material regression is the first threshold; real time is preferred, 0.5× aspirational.

## Desktop results — 11 December 2026

Standalone Chrome 158.0.8127.109, Apple M1 Pro (16 GB), macOS 26.6.2 (25G83), visible loopback static preview without cross-origin isolation. The q8 and fp32 comparisons used harness `benchmark-COEpHClQ.js` and worker assets `speech-worker-Cw8nueIN.js` and `inference-worker-IMlWSfzW.js`, respectively. The [raw desktop exports](./webgpu-desktop/) are separate from the unchanged owner baselines.

**Backend:** The [fp32 short trace](./webgpu-desktop/fp32-cold-trace.json) captured a JSEP `Gather` GPU kernel in actual speech inference, not the separate capability probe. The adapter reported Apple Metal 3, `shader-f16` and timestamp queries. The [strict run](./webgpu-desktop/fp32-strict.json) failed initialisation: ORT said the graph contained nodes assigned to the default CPU EP. This verifies **mixed GPU/CPU placement** on this stack; it does not establish the node breakdown, GPU time share, or placement on iPhone. The untimed trace and strict check used separate workers from comparison runs.

### Timed near-limit comparison

Heart, speed 1, 357/512 tokens, one cache-warm fresh worker run per configuration before the three live repeats. Control first, candidate second; no reverse-order block in this screen.

| Configuration                                         | Generation runs (s)      | Median generation (range), s | Audio (s) |  Median RTF (range) | Median submit to playable (range), s |
| ----------------------------------------------------- | ------------------------ | ---------------------------: | --------: | ------------------: | -----------------------------------: |
| [q8 WASM](./webgpu-desktop/q8-live.json)              | 48.206 / 46.052 / 46.636 |       46.636 (46.052–48.206) |    21.100 | 2.210 (2.183–2.285) |               46.659 (46.072–48.228) |
| [fp32 WebGPU, mixed](./webgpu-desktop/fp32-live.json) | 4.488 / 4.482 / 4.477    |          4.482 (4.477–4.488) |    21.075 | 0.213 (0.212–0.213) |                  4.512 (4.499–4.540) |

**90.4% less median generation time on this Mac**. This exceeds all three time targets on the tested device and fixture. It is preliminary: three repeats per configuration, one browser/Mac, no counterbalanced order, no thermal instrumentation, and no claim that mobile will match.

| Preparation case                                         |                                 q8 WASM |                                     fp32 WebGPU |
| -------------------------------------------------------- | --------------------------------------: | ----------------------------------------------: |
| Cold model / short: model preparation                    | [21.2 s](./webgpu-desktop/q8-cold.json) | [34.6 s](./webgpu-desktop/fp32-cold-trace.json) |
| Warm-cache fresh worker / near-limit: worker startup     |                                 0.058 s |                                         0.131 s |
| Warm-cache fresh worker / near-limit: model preparation  |  [0.8 s](./webgpu-desktop/q8-warm.json) |        [1.3 s](./webgpu-desktop/fp32-warm.json) |
| Warm-cache fresh worker / near-limit: submit to playable |                                48.715 s |                                         6.997 s |

The cold fp32 run had tracing enabled and first-use Heart retrieval, unlike the cold q8 run; use those startup numbers descriptively, not as a controlled end-to-end comparison. The fp32 weight read was 32.4 s with a 31.3 s resource request of unknown delivery source; q8 was 20.0 s and 19.8 s respectively. Neither measured wire bytes. Cache Storage subsequently reported both weights present. No device loss or allocation failure was observed in the fp32 timing runs, but peak process/GPU memory and storage eviction risk were not measured. The fp32 weight alone is **3.52×** q8 (233 MB larger); the adapter's advertised buffer limits are not available memory.

### Speech correctness and scope

- All six comparison runs reached native `canplay`; the WAV samples were finite 24 kHz mono, with no samples outside ±1 or near full scale (0.999–1). Peaks were 0.691 (q8) and 0.724 (fp32); RMS was 0.073 and 0.076 respectively. The longest stretch under 0.001 amplitude was 0.567 s (q8) and 0.541 s (fp32). The fp32 short trace also decoded, with a 0.549 peak and no out-of-range samples. These are anomaly checks, not a measure of intelligibility.
- The near-limit fixture's full 357-token input was accepted in both configurations. The over-budget [number-heavy regression](./webgpu-desktop/fp32-guard.json) rejected 531/512 before inference; it did not produce audio. Equal input tokens and nearly equal duration alone do not establish that the audio spoke each word.
- In [Chrome network emulation](./webgpu-desktop/fp32-offline-live.json), the warmed fp32 worker and Heart voice generated the short clip while the page reported offline: 1.528 s generation, 6.500 s audio, 1.540 s to playable. This was not a reload, a fresh-worker offline test or a physical disconnect.

### Owner desktop listening — passed

With Heart on the short and near-limit fixtures, the owner heard complete, clear, good-quality speech from both q8 WASM and fp32 WebGPU. No unexpected silence, distortion, missing words or premature endings were observed. The owner found fp32 slightly clearer, with possibly more tonal nuance. That is a subjective observation, not an objectively established quality improvement or a result for other narrators or devices.

### fp16 — rejected at the desktop audio gate

The fp32 results justified screening a candidate with half the weight bytes. The [fp16 trace](./webgpu-desktop/fp16-cold-trace.json) loaded the pinned 163 MB weights, verified a JSEP `Cast` GPU kernel and reached `canplay` with 6.500 s of mono audio. Config, tokenizer and Heart were already cached; the weight read was 14.6 s and preparation was 15.6 s. The [untraced warm-cache check](./webgpu-desktop/fp16-short-check.json) reproduced the same waveform statistics exactly.

Both fp16 short clips had **3.770 consecutive seconds below 0.001 amplitude out of just 6.500 s**, compared with 0.424 s in each matched fp32 and q8 short clip. Two-thirds of fp16 samples were below that amplitude, compared with about one-quarter for the controls. No non-finite or out-of-range samples were required for this defect to be visible. The cause is not established; the same result with tracing off rules out profiling as a necessary trigger. The hardware supports `shader-f16`, so feature availability was not sufficient. No listening or completeness claim is made and no further fp16 timings or placement investigation were warranted for this screen.

**Decision:** fp32 mixed WebGPU passed the desktop listening gate and advances to owner iPhone compatibility screening. Reject fp16 and previously tested q8 WebGPU. Production and fallbacks remain q8 WASM.

## iPhone compatibility screening run sheet

1. Use Chrome on iPhone and the built benchmark over a trusted HTTPS origin. Keep the hostname stable. Record device, OS/browser, power/Low Power Mode and any backgrounding or worker exit. Confirm storage headroom before selecting fp32 (326 MB weights, in addition to q8 and runtime files). Do not clear the established caches or fetch fp16 on the phone for this screen.
2. With **Heart / short**, choose **fp32 WebGPU → GPU kernel evidence**. It uses one fresh worker; save JSON, record cold or warm-cache preparation, and listen through “This clip should last a few seconds.” A kernel event verifies execution; no event leaves placement unverified, not CPU-only. If preparation or synthesis fails, save the failure and manually switch to q8 WASM to verify recovery. There is no automatic retry. Stop for analysis rather than starting long timed runs if compatibility or correctness is uncertain.
3. For **Heart / near-limit**, use **Comparison timing**, not trace mode. Warm the model and voice untimed for each configuration. Compare three live-worker repeats per configuration, alternating which backend goes first across matched blocks, with cooldowns, power and foreground state held consistent. Switching configurations replaces the worker, so warm again before timing. Compare medians and ranges for generation, RTF and submit-to-playable within the same session. Preserve failures and listen through “Bring a light jacket if you plan to stay after dark.” Do not compare against the historical iPhone results as if they were paired.
4. If fp32 passes, separately evaluate a fresh worker with warm assets, then warmed live-worker offline generation and reconnection. Check the over-budget number fixture rejects and a normal retry succeeds. For the subsequent validation stage use five or more repeated generations, all four narrators, sustained runs and Safari on iPhone; record any storage, memory or thermal symptoms without assuming a cause.
