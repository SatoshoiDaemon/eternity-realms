# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users

Solo RPG enthusiasts who enjoy deep character progression, buildcrafting, resource management, experimentation, customization, and discovering content, mechanics, and system interactions. They play primarily on Android phones, both in short check-ins and longer sessions for planning, customization, exploration, and build optimization.

## Product Purpose

Eternity Realms is an open-source management RPG in which players actively direct a character's development and activities. Real-time idle mechanics carry out those decisions, including while the app is closed. Success means players can shape a character's path through a rich fantasy world, experiment freely, and make meaningful progress without surrendering control of their time or game data.

## Positioning

Eternity Realms is an offline-first, mod-first single-player RPG built around player-directed systems. It is a management RPG with idle mechanics, rather than a conventional idle game: players make the decisions about progression, builds, equipment, activities, and resources; real time executes those plans. Reusable mechanics, player-authored ability constructions, and consistent, explainable simulation support strategic depth and experimentation.

## Operating Context

Players alternate between quick check-ins and extended sessions for deliberate planning. They direct character development, construct abilities, manage equipment and resources, and choose training, crafting, and exploration activities. Those plans progress in real time while the app is open or closed, after which players review outcomes and adjust their next decisions.

## Capabilities and Constraints

- The current playable loop documented in `README.md` includes queued activities and expeditions, deterministic event-based combat with reviewable records, node-based ability construction, equipment and crafting, missions, bestiary content, and a working forge.
- The product targets Android only. Its core game must remain playable without an internet connection, account, external server, cloud service, or centralized infrastructure.
- Players own their saves, characters, progression, and installed content. Local storage, portable saves, backups, and manual content management are fundamental guarantees. Do not add mandatory accounts, artificial online dependencies, monetized progression, engagement manipulation, or restrictions intended to constrain a player's single-player experience.
- Modding is a foundational capability. Official and community content should use the same registries, schemas, and extension systems wherever possible. Players should be able to create, distribute, and install content without editing game source code. Mod support should extend beyond numerical changes to content such as races, abilities, items, enemies, regions, and mechanics.
- Ability construction should let players compose effects, conditions, costs, triggers, targeting rules, and other mechanical components. Races, classes, energy systems, equipment, and abilities should interact through reusable systems while retaining distinct identities.
- Idle mechanics automate the execution of player decisions; they do not replace those decisions. Players choose what to pursue, how to develop their characters, and which activities to run.
- Combat and progression must follow consistent, reproducible rules and make outcomes understandable. Determinism supports reliable offline simulation and strategic clarity; it does not rule out probability-based mechanics or unpredictable encounters.
- Keep complexity meaningful and manageable. Improvements to accessibility and usability should reduce unnecessary friction without reducing the possibilities available to players.
- Eternity Realms should remain open-source and independently playable. Its availability must not depend on a commercial service or centralized infrastructure.

## Evidence on Hand

- `README.md` describes the current playable loop, architecture, offline behavior, Android build, and local save and backup capabilities.
- `DESIGN.md` describes the Golden Frontier visual system, the selected Sigilo das Rotas identity, the procedural art and audio foundations, and the permanent Ateliê audiovisual.
- `content/core/` contains the official JSON content pack; the app uses the shared schema-validated loader for official and external packs.
- `LICENSE` identifies the project as MIT licensed. The repository is the implementation source of truth.
- No user research, testimonials, market benchmarks, or other external validation was provided in this init. Do not invent those claims.

## Product Principles

1. **Offline by design:** core play and content management work without external services.
2. **Player ownership:** players control their saves, progression, and installed content; player agency takes priority over engagement manipulation.
3. **Modding as a foundation:** official and community content extend the same reusable systems.
4. **Depth with creative freedom:** preserve meaningful interconnected mechanics and player-created builds; make complexity understandable rather than removing it.
5. **Player-directed automation:** players set goals and plans; real-time systems execute them and provide explainable outcomes.

## Accessibility & Inclusion

Support both short check-ins and extended, deliberate play. Make complex systems understandable and manageable without unnecessary information or friction, while preserving mechanical depth and player choice.
