# Phase 0 audit probes

These are the scripts and their saved output that the Phase 0 audit ([docs/AUDIT.md](../../docs/AUDIT.md)) is based on. Each folder belongs to one auditor (`core`, `vehicles`, `characters`, `weapons`, `lighting`, `world`, `platform`), one independent verifier (`verify-*`), one bug hunter (`hunt-sim`, `hunt-client`) or one engine evaluator (`engine-keep`, `engine-godot`, `engine-other`, `engine-judge`).

Read this before running anything:

- **They are pinned to commit `c257c7e`**, the prototype before any work on the build directive. Later commits fix bugs these scripts demonstrate and move code they import. To run them, check that commit out somewhere: `git worktree add ../dr-audit c257c7e`.
- **They import the game by absolute path** (`/home/user/boise_shoothouss/...`), because they were written in a scratch folder outside the repository. Change that prefix to wherever your `c257c7e` checkout is.
- **Browser probes need Playwright and Chromium** (`NODE_PATH=$(npm root -g)`), and most start their own server on a port written at the top of the script.
- **They are evidence, not a test suite.** Nothing in CI runs them. Bugs the audit found get a proper regression test under `server/test`, `shared/test` or `client/test` when they are fixed.
- Only the scripts, their text output and the screenshots the audit cites are here. Downloaded toolchains (Godot, Rust crates, Electron bundles, node_modules) were left out; the engine evaluators' notes say what they fetched and how.
