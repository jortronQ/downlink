# Downlink: npm versus pnpm install benchmark

24 December 2026 (AEST). npm 11.21.3 versus pnpm 12.30.1 on Node.js 24.24.0. Apple M1 Pro (MacBookPro18,3), 16 GiB RAM, macOS 26.6.2 (25G83), APFS with 4 KiB allocation blocks, connected to AC power. See the [environment record](evidence/environment.txt).

## Results

| Installation scenario | npm median (range), s | pnpm median (range), s | npm ÷ pnpm |
| --------------------- | --------------------: | ---------------------: | ---------: |
| Cold, local mirror    |   2.982 (2.615–3.536) |    1.949 (1.594–3.564) |      1.53× |
| Warm, offline         |   2.552 (2.245–3.226) |    0.206 (0.180–0.465) |     12.37× |
| Repeat, offline       |   2.769 (2.501–3.515) |    0.053 (0.050–0.123) |     52.12× |
| Normal warm, offline  |   3.535 (3.313–3.925) |    0.198 (0.187–0.323) |     17.84× |

For reproducibility, the two batch medians (npm / pnpm) were:

| Scenario             |    Batch 1, s |    Batch 2, s |
| -------------------- | ------------: | ------------: |
| Cold, local mirror   | 3.023 / 2.208 | 2.841 / 1.823 |
| Warm, offline        | 2.627 / 0.206 | 2.514 / 0.207 |
| Repeat, offline      | 2.784 / 0.056 | 2.737 / 0.052 |
| Normal warm, offline | 3.528 / 0.250 | 3.535 / 0.194 |

Median cold mirror requests: npm 177; pnpm 556.5. The sum of response payload sizes for attempted GETs was 155.3 / 255.0 MiB respectively, including registry metadata. This is not a wire-byte count: clients can cancel responses. No measured request missed the mirror.

## Disk use

| Storage measure, MiB                                         |   npm |  pnpm |
| ------------------------------------------------------------ | ----: | ----: |
| Project tree, logical file bytes                             | 446.3 | 446.5 |
| Package cache/store, logical file bytes                      | 155.5 | 621.7 |
| Extra physical allocation for the installed project          | 459.7 |   2.1 |
| Physical package cache/store retained                        | 162.1 | 401.4 |
| Physical auxiliary registry/tool state retained              |   0.0 |  30.1 |
| Physical total with project, cache/store and auxiliary state | 621.8 | 433.6 |

pnpm reported **cloned** on this APFS volume. Across the project and retained cache/store, the inode scan found 0 repeated inode entries for npm and 0 for pnpm. Clones have different inodes, so the physical APFS measurements, not the sum of logical or per-file block sizes, account for clone sharing.

As a cross-check, deleting the installed project freed 459.7 MiB for npm and 2.1 MiB for pnpm. Small changes may reflect filesystem metadata and package-manager log writes.

## Comparison inputs

Both detached worktrees start at Downlink main commit `4c489839b651568f9dd78e4e3f838cd349119744`. npm uses that commit’s unmodified manifest and npm lockfile. pnpm uses the technically reviewed migration snapshot, including its pnpm lockfile, explicit build permissions and direct `sharp@0.34.5` entry. Application, worker, benchmark and test sources are identical; differences are limited to package management, documentation, CI and how the Vite configuration obtains benchmark version metadata. All 251 distinct application dependency name/version pairs and their integrity hashes match across lockfiles. The 17 additional pnpm entries describe pnpm itself and its platform binaries. The macOS installations also contained the same 177 package versions. See the [input hashes](evidence/inputs.json) and [installed inventory comparison](evidence/installed.json).

## Timing protocol

Adapted from the Horizons controlled rerun: two batches of ten measured runs per manager and scenario; two untimed warm-ups per manager before each batch. This runner alternates the manager after every install and reverses which goes first in batch two. Runs are sequential. The monotonic wall timer covers process launch to exit and excludes cleanup, fixture seeding and validation. Median times pool all 20 measured runs; batch medians and individual times are retained.

| Scenario    | Project state at command start | Package caches                                                                                           | Scripts                          |
| ----------- | ------------------------------ | -------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Cold        | No `node_modules`              | Both the manager’s package cache/store and auxiliary state cleared before its run; fixed loopback mirror | Off                              |
| Warm        | No `node_modules`              | Private cache/store preseeded per batch, offline                                                         | Off                              |
| Repeat      | Existing install retained      | Private cache/store preseeded per batch, offline                                                         | Off                              |
| Normal warm | No `node_modules`              | Private cache/store preseeded per batch with scripts enabled, offline                                    | Normal policy, with CUDA skipped |

Cold means an empty **package-manager** cache, not a cold OS disk cache or an unseeded public registry. The loopback mirror first caches pinned registry responses, then refuses all upstream misses during measurements. This controls the network and content inputs but retains the managers’ own request patterns. Offline samples made no mirror requests. The normal row is separate: npm uses its normal lifecycle behaviour, pnpm applies the migration’s allowlist and can reuse cached esbuild build outputs. Both receive `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`. The [npm lifecycle log](evidence/npm-lifecycle.txt) confirms that npm invoked esbuild, sharp, ONNX Runtime’s Node package and protobufjs. The pnpm policy allows only esbuild.

Equivalent commands (run in each manager’s worktree; the harness supplies distinct absolute paths and the mirror URL):

```sh
npm ci --no-audit --no-fund --cache "$npm_cache" --registry "$mirror" --ignore-scripts
pnpm install --frozen-lockfile --store-dir "$pnpm_store" --reporter=append-only \
  --registry "$mirror" --ignore-scripts
```

Add `--offline` for all non-cold measured samples. Omit `--ignore-scripts` only for the normal row. The npm repeat row intentionally uses `npm ci`, which removes and rebuilds the existing tree; pnpm can reuse its existing frozen install. The repeat speedup therefore compares these exact commands, not equivalent reinstall work or `npm install`.

## Storage protocol

With scripts disabled, seed each cache/store on a freshly mounted APFS image, remove its installed tree, then reinstall offline on the same volume. Measure APFS free-block deltas before seeding, after reinstalling, after deleting `node_modules` and after deleting auxiliary state. The cache/store and project measurements are separate; the project figure is the extra physical allocation while that cache/store is retained. A shared clone’s blocks are not counted again for the project. Report path-attributed logical sizes separately, counting each device/inode once and not following symlinks. The raw data also includes per-tree `st_blocks`, which can charge APFS clone extents to both inodes and should not be added to estimate physical usage. These deltas include filesystem metadata and are not exact per-file exclusive byte counts.

## Reproduce

Use the same versions above and a new evidence root for each run. The macOS probe mounts a disposable APFS sparse image; the timing run uses the host’s normal APFS volume. Neither run changes the migration worktree.

```sh
# Set repo to the repository path, migration_ref to the migration commit
# (or its branch), and evidence_root to this report’s containing directory.
# Use Node 24.24.0, npm 11.21.3 and pnpm 12.30.1 on PATH.
bench=$(mktemp -d)
base=4c489839b651568f9dd78e4e3f838cd349119744
git -C "$repo" worktree add --detach "$bench/npm" "$base"
git -C "$repo" worktree add --detach "$bench/pnpm" "$base"
git -C "$repo" diff --binary "$base" "$migration_ref" -- \
  .github/workflows/pages.yml .prettierignore AGENTS.md BRAND.md DEVELOPMENT.md README.md \
  package.json package-lock.json pnpm-lock.yaml pnpm-workspace.yaml vite.config.js \
  | git -C "$bench/pnpm" apply

node "$evidence_root/run.mjs" "$bench" timing
sh "$evidence_root/storage-probe.sh" "$bench"
node "$evidence_root/installed-inventory.mjs" "$bench"
node "$evidence_root/summarise.mjs" "$bench/evidence"
```

The runner creates its own blank npm configs and private XDG state. It opens only a loopback port; internet access to the public npm registry is needed to seed the mirror on a new run. See [runner](run.mjs), [storage probe](storage-probe.sh), [raw timings](evidence/timing.jsonl), [storage observations](evidence/storage.jsonl) and [machine-readable summary](evidence/summary.json).

## Limits

One Mac, one dependency graph and one two-batch campaign. No claims about public-registry download time, Linux/CI cache restoration, Windows, SSD cold-cache behaviour or long-lived stores shared across repositories. Cloning is specific to the tested APFS layout; another filesystem or a store on a different volume can change both timing and physical space. The benchmark runs were performed before committing, without modifying the reviewed migration worktree or pushing, merging or deploying.
