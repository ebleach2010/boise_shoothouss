# Desktop app (macOS first, Windows preset)

The desktop build is the same game in its own window, with the game server inside it. No browser, no hosting
account: open the app, create a lobby, share the code.

It is an Electron shell (`desktop/`): a Chromium window for the Three.js client, and the unmodified authoritative
Node server running beside it in a separate process. The window just opens `http://127.0.0.1:<port>/`, which that
embedded server answers. Lobby codes, reconnects and bots behave exactly as on the web build because it *is* the
same server and the same client.

## What has actually been verified

Read this table literally. "Exported" means the app bundle was assembled, not that anyone played it.

| Claim | Status | Evidence |
|---|---|---|
| Runs unpackaged in development | Verified on Linux (software rendering) | `npm run desktop:start` |
| Packaged app boots, embedded server starts, lobby + bot match runs | Verified on Linux x64, packaged build | `npm run desktop:smoke -- --software-gl` → PASS |
| macOS Apple Silicon `.app` exported | Yes, cross-built on Linux, **unsigned** | `Mach-O 64-bit arm64 executable` |
| macOS Intel `.app` exported | Yes, cross-built on Linux, **unsigned** | `Mach-O 64-bit x86_64 executable` |
| macOS app built, ad-hoc signed and launched on a Mac | See `docs/EVIDENCE_LOG.md` (GitHub-hosted macOS runner, a virtual machine) | `.github/workflows/desktop.yml` |
| Tested on a physical MacBook | **No.** Nobody has run it on real Mac hardware yet | — |
| Windows x64 preset | `.exe` assembles. **Never launched by a person.** Built off Windows it keeps the stock Electron icon | `npm run desktop:pack -- --platform=win32 --arch=x64` |
| Signed with an Apple Developer ID / notarized | **No.** That needs a paid Apple developer account | — |

## Build it on your Mac

Needs Node 20 or newer.

```bash
npm ci                      # game dependencies
npm run desktop:install     # Electron + packager (kept out of the main install so web deploys stay small)
npm run desktop:pack        # builds for the Mac you are on (Apple Silicon -> arm64, Intel -> x64)
open "desktop/out/Downtown Rampage-darwin-arm64/Downtown Rampage.app"     # or ...-darwin-x64/...
```

Built on a Mac, the script signs the bundle ad hoc (`codesign --sign -`). That is a local, anonymous signature:
enough for macOS to run it on the machine that built it, not enough to stop the warning on other people's Macs.

To build the other architecture, or the Windows preset, name it:

```bash
npm run desktop:pack -- --platform=darwin --arch=x64
npm run desktop:pack -- --platform=win32 --arch=x64
```

## Running a build that came from somewhere else (a zip from CI, or one cross-built on Linux)

macOS marks downloaded apps as quarantined and refuses unsigned ones. Two commands in Terminal fix both, once:

```bash
xattr -dr com.apple.quarantine "/path/to/Downtown Rampage.app"
codesign --force --deep --sign - "/path/to/Downtown Rampage.app"
```

Then double-click it. If macOS still objects: System Settings → Privacy & Security → "Open Anyway".
You are trusting an unsigned app when you do this; only do it for a build you made or got from this repository's CI.

**Apple Silicon vs Intel.** Use the `arm64` build on M-series Macs and the `x64` build on Intel Macs. The `x64`
build also runs on Apple Silicon through Rosetta, slower. Apple Silicon will not run native code with no signature
at all, which is why the second command above matters there. Minimum macOS: 11.

## Playing with other people

- **Same computer hosts, friends on the same network:** Game → *Host on local network*. The app shows an address
  like `http://192.168.1.20:2567`. Friends open it in their copy of the app (Game → *Connect to a server…*) or in
  any browser, then type your lobby code. macOS may ask whether to allow incoming connections: allow it.
- **A hosted server:** Game → *Connect to a server…* and enter its address. The window then loads that server's own
  client, so client and server versions always match.
- By default the embedded server listens on this computer only (`127.0.0.1`), so nothing is exposed until you turn
  hosting on.

## Flags

`--lan` host on the network from the start · `--port=2567` · `--server=http://host:port` skip the embedded server ·
`--debug-hooks` enable the test-only teleport/grow commands · `--software-gl` no-GPU machines only ·
`--smoke [--smoke-seconds=8] [--smoke-out=file.json]` automated launch test.

## Launch test

```bash
npm run desktop:smoke                 # packaged app for this machine
npm run desktop:smoke -- --dev        # unpackaged
```

It starts the app, which boots its server, creates a lobby through the normal protocol, adds a bot, starts a match,
samples frame times for a few seconds and prints them with the GPU and CPU it ran on. Exit code 0 means it got a
running match. On a machine without a GPU add `--software-gl`; the frame times are then meaningless for a real Mac.

## What is in the bundle

`Contents/Resources/app/`: `main.cjs` (shell), `preload.cjs`, `server/server.mjs` (the server bundled into one file),
`client/` (the built web client), `maps/boise.json`. About 2 MB of game in about 260 MB of Electron.
The page gets no Node access (`contextIsolation`, sandbox on); links open in the system browser.
