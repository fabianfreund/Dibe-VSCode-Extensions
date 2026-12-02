# OneMoreRoute Ship

A VS Code window (an editor tab, or a window of its own) for shipping OneMoreRoute (`pnpm ship`, `scripts/ship.mjs` in the game repository) and seeing its
builds on the Dibe backend.

Open it from **$(rocket) Ship** in the status bar, or `Ship: Open` / `Ship: Open in its own window` in the command
palette. The tab comes back after a reload.

- **Checkout:** branch and channel, the version in `versions.ts`, the build version a ship of HEAD publishes, and what
  ship would refuse (uncommitted work, not pushed, a release not tagged, no release key, a version published already).
- **Ship:** pick the systems (mac, Windows, Linux) and, on `master`, the itch.io downloads; runs
  `node scripts/ship.mjs --platforms=… [--downloads]` and shows each step as it runs, with its time and last lines.
  Stop asks first. The whole output is in the Output panel, "OneMoreRoute Ship". Bumping the version or switching
  branch: the interactive menu (`pnpm ship` in a terminal), from the button or the bar at the top.
- **Builds:** the newest published build of each channel, then every build per channel (status, systems, size,
  downloads); a click opens its files and notes.

Reads the release key from `.env.release.local` (or `DIBE_RELEASE_KEY`) in the game repository and sends it only to
the backend (`DIBE_ENDPOINT`, or the setting `omrShip.endpoint`). Activates in a workspace with `scripts/ship.mjs`.

```sh
npm install
npm run package                                  # onemoreroute-ship-<version>.vsix
code --install-extension onemoreroute-ship-0.2.0.vsix
```
