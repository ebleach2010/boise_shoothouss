# Evidence log

What was actually run, where, and what came out. Newest phase at the bottom. Nothing in here is a plan or an
intention: if a line says something works, the command next to it is how that was checked.

Three kinds of machine appear below. They are not interchangeable:

- **Dev container**: Linux x64, 4 cores (Xeon 2.1 GHz), 16 GB, **no GPU**. Chromium draws with SwiftShader (software).
  Frame rates measured here only compare one build with another on this same box.
- **GitHub macOS runner**: `macos-latest`, macOS 26.7, "Apple M1 (Virtual)", 3 cores, 7 GB, Apple paravirtual GPU through
  Metal. A virtual machine in a data centre. It is real macOS on real Apple Silicon, but it is not a MacBook.
- **A physical MacBook**: nobody has run this game on one yet. Every Mac claim below is from the runner.

## Phase 0 — starting point (commit `c257c7e`)

### Baseline of the existing prototype

| Check | Command | Result |
|---|---|---|
| Types | `npm run typecheck` | clean |
| Unit tests | `npm test` | 35 / 35 |
| Socket protocol | `npm run test:protocol` | 12 / 12 |
| Two-browser end to end | `npm run test:e2e` | 28 / 29. Failing: "engine and headlights toggle independently". The audit traced it to the test, not the game: the server flips the flag in 3–50 ms, the HUD under software rendering shows it 1.0–1.5 s later and the test gives up first |
| Production build | `npm run build` | OK |

### Native desktop build (`desktop/`, see docs/DESKTOP.md)

| What | Where | Result |
|---|---|---|
| Packaged app boots, embedded server starts, lobby + bot match runs | Dev container, Linux x64, software rendering | PASS (`npm run desktop:smoke -- --software-gl`) |
| macOS arm64 and x64 `.app`, Windows x64 `.exe` assembled | Dev container (cross-build) | All three assemble. Unsigned |
| macOS arm64 `.app` built, ad-hoc signed, signature verified, launched, match run | GitHub macOS runner | PASS. `codesign --verify --deep --strict` OK, `Signature=adhoc`, `TeamIdentifier=not set` |
| macOS x64 `.app` on an Intel Mac | GitHub `macos-15-intel` runner (i7-8700B, macOS 15.7), 2 runs | **Not established.** App starts, embedded server starts, page loads, then WebGL refuses to start because the runner has no usable GPU (`GL_VENDOR = Disabled`); a retry with software rendering timed out loading. Says nothing either way about a real Intel Mac |
| macOS x64 `.app` under Rosetta on the Apple Silicon runner | GitHub macOS runner, 3 runs | **1 pass, 2 fails.** The pass ran a match at 19.7 fps over 10 s (median frame 16.8 ms, hitches to 1.1 s). The fails lost the page mid-test. Treat the Intel build as unproven |
| Windows x64 app built and launched | GitHub `windows-latest` runner (no GPU, Microsoft Basic Render Driver), 2 runs | PASS: lobby, bot match, benchmark scenes at 8–12 fps in software. Never run on a real PC |
| Physical MacBook | — | **Not tested** |

### Frame times before any visual work (the "before" column for Build 1)

Fixed scenes from `client/src/game/bench.ts`: same place, body size and camera pose on every build.
GitHub macOS runner, packaged arm64 app, 1024×642 at 1× pixel ratio, quality "high", 6 s per scene, display capped at 60 Hz.
Run of commit `77c4442` on an "Apple M1 (Virtual)" runner. A second run on an "Apple M2 Pro (Virtual)" runner gave 60.0 fps in every scene (p95 ≤ 18.4 ms): the runner hardware varies between runs, so compare runs with care.

| Scene | Player height | fps | frame ms avg | p95 | p99 | max | our CPU ms avg | draw calls | triangles |
|---|---|---|---|---|---|---|---|---|---|
| taxi-spawn | 15 cm | 59.3 | 16.86 | 17.7 | 22.2 | 55.4 | 1.29 | 95 | 75k |
| storefront-6in | 15 cm | 60.0 | 16.66 | 17.7 | 18.2 | 19.5 | 0.77 | 40 | 71k |
| interior-6in | 15 cm | 59.8 | 16.72 | 17.7 | 24.9 | 44.3 | 0.87 | 40 | 71k |
| street-1m | 1.2 m | 59.7 | 16.76 | 17.7 | 27.0 | 34.3 | 0.75 | 40 | 70k |
| storefront-1m | 1.2 m | 59.7 | 16.76 | 18.1 | 28.6 | 41.0 | 0.80 | 46 | 77k |
| flashlight-1m | 1.2 m | 58.0 | 17.24 | 20.9 | 42.2 | 63.0 | 1.63 | 43 | 70k |
| service-road-1m | 1.2 m | 58.7 | 17.05 | 17.8 | 32.7 | 71.0 | 1.04 | 88 | 80k |
| giant-19m | 19.5 m | 59.3 | 16.85 | 18.5 | 32.2 | 39.5 | 3.68 | 364 | 152k |
| giant-156m | 156 m | 60.0 | 16.66 | 17.9 | 18.5 | 30.8 | 4.82 | 747 | 220k |

Read it as: the prototype is pinned at the display's 60 Hz on that machine at that small window, with occasional
hitches (the max column). The whole launch (first 10 s of a match, city chunks still loading) averaged 49–51 fps with a
worst frame of 300–480 ms. The window is small and the pixel ratio is 1, so this is a floor to defend, not proof of
60 fps on a Retina MacBook screen.

Same scenes in the dev container (software rendering, 1280×720, while other jobs were using the CPU): 4–7 fps. Useful
only as a like-for-like comparison on that box.

### Simulation cost before the physics work

`npm run bench:sim` (headless, real `Match` with four bots, 60 s of game time), dev container:

| | avg | p95 | p99 | max |
|---|---|---|---|---|
| ms per 30 Hz tick, one match | 0.082 | 0.164 | 0.559 | 4.29 |
| ms per tick, eight matches at once | 0.382 | 0.696 | 1.002 | 2.12 |

Budget is 33.3 ms per tick, so one match uses about 0.25 % of it. Snapshots are about 990 bytes of JSON each, 20 a
second: roughly 158 kbit/s per client. This is the headroom the rigid-body vehicles, items and lighting checks spend.

### Before pictures

`tools/capture/capture.mjs` photographs the same scenes with two real clients in the match. The "before" set was taken
at `c257c7e` in the dev container (software rendering, 1280×720, quality high) and is kept in `docs/media/before/`.

## Phase 0 audit (2026-12-06)

Full write-up: [AUDIT.md](AUDIT.md), one page per area under `docs/audit/`, probe scripts and their output under
`tools/audit/`.

What was run: 20 agents over about 4.5 hours on the dev container (Linux x64, 4 cores, no graphics card). Seven
auditors classed every feature the directive mentions by running it at commit `c257c7e`; seven independent verifiers
re-ran the evidence and changed statuses where it did not hold; two bug hunters attacked the simulation and the client;
three evaluators and a judge compared engines by building probes (Electron bundles for macOS and Windows, Jolt and
Rapier physics on the real map, Godot 4.7 exports, Three.js WebGL2 and WebGPU lighting tests).

| | CURRENT | PARTIAL | MISSING | BROKEN |
|---|---|---|---|---|
| 275 features, after independent verification | 70 | 76 | 103 | 26 |

What this is not: a result from a Mac, from a real network, or from a person playing. Every match in it ran on
localhost with at most four browser clients rendering in software at 2 to 10 frames a second. The verifiers' pass moved
the totals a long way from the auditors' first pass (first pass, six of seven areas: 66 / 24 / 66 / 10), almost all of it
towards PARTIAL, MISSING and BROKEN.

Engine verdict: keep the TypeScript stack in an Electron shell. The physics choice differs from the judge's and is
explained, with the test that would reverse it, at the end of AUDIT.md.
