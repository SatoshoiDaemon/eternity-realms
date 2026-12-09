# Eternity Realms

Eternity Realms is an open source high-fantasy management RPG for Android. Players actively shape characters, builds, equipment, expeditions, and resources; real-time systems carry out those decisions while the game is closed. The game is offline-first, MOD-first, and keeps saves and installed content under the player's control.

## Current playable loop

- Create a character with a data-defined starter race and class.
- Queue a mining, gathering, or expedition session, close the app, and reconcile elapsed time when it opens again.
- Expeditions run deterministic, event-based battles against weighted encounters, groups, variants, elites, and bosses. The combat record keeps the seed, combat state, and detailed log for offline review.
- Build abilities in the node editor, equip them, and order their automatic combat priority. The same compiled actions run in the arena and during expeditions.
- Loot feeds a working forge: collect materials, craft equipment, equip it, and carry its damage, mitigation, speed, and material properties into combat.
- Browse the bestiary to inspect enemy tags and their counterplay; dungeon and raid results add unlocked nodes to the character library.
- Grant configured items, experience, loot, node unlocks, and combat history once, in the same SQLite transaction as the save and domain-event history.
- Queue up to five sessions per character, edit and reorder queued sessions, or cancel the active cycle.
- Load official JSON through the same schema-validated content-pack loader used by external packs.
- Run Lua transforms in a WebAssembly runtime. SQLite and Lua WebAssembly files are copied into the local app assets so the runtime does not fetch them from the internet.

The initial mining and foraging rewards, and the 80 XP per-level threshold, are explicitly provisional data. Change the content JSON when the game rules are ready; the session engine does not encode reward values or a level curve.

## Mobile experience and management

The app is organized around five destinations: Activities, Combat, Home, Missions, and Character. Each destination has focused subsections for its systems, while a single queue still handles up to five combat or noncombat sessions. The interface uses custom in-game dialogs, selectors, switches, and bottom navigation instead of browser controls that open native Android UI.

Golden Frontier is the unified visual identity, with system, light, and dark appearance choices. Geometric pixel-art marks, original procedural icons, bundled fonts, tactile game controls, seeded landscapes, synthesized music, and sound feedback are generated or rendered locally. Settings contains the permanent **Ateliê audiovisual**: players can change biomes and world light, browse all ten asset families, preview music and effects, inspect public generation seeds and parameters, and review render metrics. Saves and profile data remain local; Android builds can schedule daily or weekly backups with WorkManager, and the browser build has a local backup fallback. Settings also manages characters, imported content mods, local notifications, diagnostics, changelogs, and optional GitHub release checks.

Versioned changelog JSON ships with the app, so the news screen works offline. A tag-triggered workflow builds the Android APK and publishes it with generated release notes. No in-app APK installer is included.

## Requirements

- Node.js 24 and npm.
- Java 21, Android SDK platform 36, and Android build tools 36.0.0 to build the debug APK locally.

## Development

```sh
npm ci
npm run dev
```

The app opens at the Vite development URL. It uses Capacitor SQLite in the browser, backed by `jeep-sqlite` and IndexedDB, and the native SQLite plugin on Android.

Useful project commands:

| Command                     | Purpose                                                                        |
| --------------------------- | ------------------------------------------------------------------------------ |
| `npm test`                  | Run unit and integration tests                                                 |
| `npm run coverage`          | Run tests and enforce 100% line, branch, function, and statement coverage      |
| `npm run typecheck`         | Check TypeScript types                                                         |
| `npm run lint`              | Run ESLint                                                                     |
| `npm run format:check`      | Check formatting                                                               |
| `npm run validate:content`  | Validate the JSON content pack and references                                  |
| `npm run assets:visual`     | Generate and optimize the local procedural realm crest                         |
| `npm run licenses:generate` | Generate offline third-party license notices for the installed lockfile        |
| `npm run build`             | Generate local art and license notices, copy WASM assets, typecheck, and build |
| `npm run android:sync`      | Build the web app and sync Capacitor's Android project                         |
| `npm run android:apk`       | Build a debug APK (requires the Android SDK)                                   |

All production behavior is developed test-first. The Vitest coverage thresholds apply to source and build-asset preparation code; tests are not excluded to lower coverage.

The development and production build hooks generate `public/realms/crest.svg` and `public/licenses/third-party.html`. The production build also copies the dependency-matched SQLite and Lua WebAssembly files into `public/assets/`. These outputs are reproducible and ignored by Git; the source scripts, lockfile, and runtime brand assets are versioned.

## Architecture

- `src/domain/`: character model, progression, timed session engine, and domain events. This code has no React or Capacitor dependency.
- `src/content/` and `content/core/`: Zod schemas, shared content-pack loader, and a small official JSON pack.
- `src/combat/`: reusable player/enemy actors, executable tag rules, deterministic virtual-time combat, loot tables, and expedition simulation.
- `src/nodes/`: typed graph validation and compilation, glyphs, sigils, and the character's versioned construction library.
- `src/persistence/`: versioned SQLite migrations, atomic save/event transactions, idempotent event IDs, and Capacitor adapters.
- `src/mods/`: Lua/WebAssembly transform boundary. Content packs are JSON and validated through the same loader regardless of source.
- `src/app/`: five-destination game UI, settings, diagnostics, changelog, and gameplay panels.
- `src/visual/`: Golden Frontier palettes, reproducible scene generation, sprite grammar, Canvas/Pixi renderers, shared game components, animation, and procedural audio.
- `src/visual/styles/`: shared theme tokens and Atelier art direction.
- `scripts/`: reproducible local art and third-party notice generation.
- `android/`: generated Capacitor Android host, synced from the web app.

The session engine uses a persisted elapsed-time watermark and last-observed timestamp rather than relying on the device clock alone. On foreground startup it processes elapsed cycles in order, simulates any expedition with a session-derived seed, stores rewards and processed event IDs atomically, and leaves the character idle when the queue ends. A clock rollback cannot reopen a completed cycle or replay its rewards. The queue is never restarted automatically. Combat uses virtual time and a saved PRNG state, so continuous play and offline batches produce the same event order.

## Content packs

The official pack is in `content/core/`. External content can be passed as `{ manifest, records, nodes?, glyphs?, sigils?, visuals?, audioCues?, rules? }` objects to `loadContentPacks`; visual recipes and audio motifs use the same schema-validated override path as official content. Mods can add or replace procedural sprite families, regional marks, and audio motifs without embedding remote assets. Node, glyph, sigil, and tag records use their shared registries. No RP administration rules are enforced by the game.

## Visual and audio foundations

`src/visual/` uses SVG.js for local heraldic sprites, `@thi.ng/geom` and Clipper2 for terrain geometry, chroma.js for semantic palette work, Anime.js for interface motion, PixiJS for WebGL acceleration with Canvas 2D fallback, and Tone.js for synthesized music and effects. Seeded random generation keeps landscapes and asset variants reproducible. Audio and PixiJS load when their experiences are opened. Third-party dependency and font notices are generated at build time and available offline in Settings → About.

## Android and CI

`npm run android:add` creates the Capacitor Android host. On machines without the Android SDK, the GitHub Actions workflow installs the SDK, syncs Capacitor, builds `app-debug.apk`, and uploads it as a short-lived artifact. The workflow compiles the APK; physical-device behavior still needs device validation.

The main CI workflow runs typecheck, lint, formatting, 100% coverage, content and changelog validation, web build, and dependency audits on pushes to `main` and pull requests targeting `main`. The tag workflow also runs these quality checks before producing an Android APK and GitHub Release.

## License

MIT. See [LICENSE](LICENSE) and [the third-party dependency review](docs/third-party-licenses.md).
