# Phase 0 report: audit, engine decision, Mac app, benchmarks

Phase 0 changes no gameplay. It establishes what the prototype really does, how it will be shipped on a Mac, and what the eight builds are written against.

## 1. Changed files and commits

| Commit | What |
|---|---|
| `4d36a98`, `49baf0c` | `desktop/`: Electron shell with the game server embedded; launch test with a software-rendering fallback |
| `77c4442`, `17b620e` | Frame-time instrumentation, four fixed benchmark scenes, same-pose capture tool, headless simulation benchmark |
| `8bdf8dd`, `485495b` | Two fixes found on the way: an e2e timing race, and a reconnected player who could not move |
| `ca5a67d` | Golden-trace tests: three seeded matches hashed end to end |
| `2ce01e6` | Interaction gallery tool: a screenshot is kept only when game state proves the interaction happened |
| `ccb0ec9`, `a719020` | `docs/BUILD_CONTRACTS.md` and the code it describes: wire protocol v2 types, feature switches (all off), rigid-body and lighting core, server and client system interfaces |
| `420b5a0` | The audit: `docs/AUDIT.md`, `docs/audit/`, `tools/audit/` |

## 2. Before and after

There is no gameplay "after" in this phase. The "before" that later builds are compared with is recorded: pictures in `docs/media/before/` (taken at `c257c7e`), frame times and simulation cost in `docs/EVIDENCE_LOG.md`, and three golden-trace hashes in `server/test/golden.test.ts`.

## 3. Video and screenshots

- Before pictures: `docs/media/before/`.
- Screenshots the audit cites as evidence: under `tools/audit/*/shots` and `tools/audit/*/out`.
- No new gameplay footage; nothing in the game looks different yet.

## 4. Gameplay checklist

The audit classed 275 features at `c257c7e`, each by running it, each re-checked by a second agent.

| | CURRENT | PARTIAL | MISSING | BROKEN |
|---|---|---|---|---|
| All areas | 70 | 76 | 103 | 26 |

- **Working:** lobby codes, 4-player cap, six-inch taxi start with pistol and blade, doubling on a kill, reset on death, win at 392 m, reconnect into a running match (after `485495b`), server authority over damage, growth and the win.
- **Partial:** lag compensation (correct only at low ping), spawn protection (a protected player can still ram), quality presets (only fully applied after a reload), the two-browser test suite (timing-sensitive without a graphics card).
- **Missing:** every new mechanic in the directive, plus things the prototype never had: a match end other than 12 straight kills, protection for a disconnected player, a heartbeat for silent connections, last-damager kill credit.
- **Broken:** about 20 separate defects, listed in `docs/AUDIT.md`. The ones that will bite first: kill credit for explosives, giants thrown hundreds of metres when rampage is off, simulation speed following client frame rate below 10 fps, a rocket fired while hugging a wall spawning behind it.

None of the broken items is fixed in Phase 0 apart from the two commits named above.

## 5. Benchmark device and frame time

- **Device:** GitHub's hosted macOS runner, "Apple M1 (Virtual)", 3 cores, 7 GB, macOS 26.7, Apple paravirtual GPU through Metal. It is real macOS on Apple Silicon in a data centre. **It is not a MacBook, and nobody has run the game on a physical MacBook.**
- **Result:** the packaged arm64 app, 1024×642 at 1× pixel ratio, quality high, holds the display's 60 Hz in all four benchmark scenes, with occasional hitches. Per-scene figures are in `docs/EVIDENCE_LOG.md`. A small window at 1× is a floor to defend, not proof of 60 fps on a Retina screen.
- **Intel Mac:** not established. The Intel runner has no usable GPU; under Rosetta the Intel build passed 1 run in 3.
- **Windows:** the app builds and launches on a runner with no graphics card, 8 to 12 fps in software. Never run on a real PC.
- **Server:** 0.082 ms average per 30 Hz tick for one four-bot match (budget 33.3 ms).

## 6. Multiplayer test result

- Unit and golden-trace tests: 148 passing at `ccb0ec9`.
- Raw-socket protocol test: 12/12 at the audited commit.
- Two-browser suite: 28/29 on quiet runs and 24/29 under load at the audited commit; the race behind the usual failure is fixed in `8bdf8dd`, the other fixed waits are not.
- The auditors also ran four real browser clients in one match on the production bundle: all four agreed on every player's position, saw the same kill, growth and victory.
- All of it on localhost. Nothing over a real network, no people.

## 7. Blockers and next integration step

- **No blocker.**
- **Decision for the owner to overrule if they disagree:** the engine panel recommends the Jolt physics engine; the contracts use hand-written deterministic physics instead, with a test course in Build 3 as the gate that would reverse it. Reasons are at the end of `docs/AUDIT.md`.
- **A real Mac run is the one thing this phase could not produce.** The app is attached to each green "desktop" run under the repository's Actions tab; opening it on a MacBook and sending back the frame-time line it prints would replace the virtual-machine numbers.
- **Next:** finish splitting the server and client into systems (in progress, behaviour pinned by the golden traces), correct the doc claims the audit caught, fix the broken list with a regression test each, then Build 1 (lighting and exposure).
