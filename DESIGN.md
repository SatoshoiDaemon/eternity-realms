---
name: Eternity Realms
description: A living high-fantasy diorama rendered with Golden Frontier colors and a geometric pixel-art grammar.
---

# Eternity Realms Visual Foundation

## Creative North Star: The Tactical Codex

Eternity Realms is a management RPG in which the player directs a character's development and the game advances those decisions over real time. Its interface should feel like an instrument for charting a character's life in a vast fantasy world: a field codex, a frontier map, and a small illuminated diorama.

The approved visual concept is **The Living Frontier Diorama**. It establishes the atmosphere and craft level for the shared artistic toolkit; it is not the limit of what later game screens or content can depict. The first implementation establishes reusable rendering, shape, color, type, motion, and sound systems for all future regions, equipment, characters, creatures, energies, effects, buildings, symbols, and ornament.

### Art direction

- Detailed, readable geometric pixel art with layered silhouettes, stepped edges, faceted light, material texture, and deliberate negative space.
- A warm, inviting high-fantasy wilderness: open horizons, old kingdoms, travel, discovery, and the traces of lived-in places.
- Ornamental details use heraldry, carved corners, map marks, stitched rules, waystones, leaves, and worked metal. Decoration supports interaction and reading.
- Interfaces remain recognizably part of a game world. Avoid generic SaaS dashboards, corporate UI, excessive glass effects, pill-shaped controls, and unmodified outline-icon packs.
- Procedural output is authored in code and data recipes. The game does not require remotely hosted art, sound, fonts, accounts, or services.

## Golden Frontier

These six colors are foundational references, not a closed palette.

| Name            | Hex       | Primary use                                             |
| --------------- | --------- | ------------------------------------------------------- |
| Forest Charcoal | `#242B26` | Deep canvas, ink, and night-side contrast               |
| Woodland Green  | `#3F5140` | Forest surfaces, carved frames, and grounded controls   |
| Wild Sage       | `#73845D` | Foliage, secondary surfaces, and natural status accents |
| Ancient Oak     | `#936B40` | Wood, earth, leather, and structural ornament           |
| Frontier Gold   | `#D6AB55` | Discovery, selected states, rewards, and warm light     |
| Warm Parchment  | `#F2DFB3` | Reading surfaces, labels, highlights, and map stock     |

The semantic palette adds accessible foregrounds, surfaces, borders, focus, success, information, warning, danger, and rarity. Regional identities and elemental effects can add their own hues while retaining clear semantic labels and shape cues. The dark and light variants share the same material identity. New installations follow the operating-system appearance setting; players can choose either variant directly.

## Brand identity

The selected mark is **Sigilo das Rotas**: an open, segmented ring with a branching center that evokes continuity and exploration. The production web assets live in `public/brand/`; the Android adaptive icons, legacy density icons, and portrait/landscape splash assets live under `android/app/src/main/res/`. Use Frontier Gold on Forest Charcoal for dark surfaces and Forest Charcoal on Warm Parchment for light surfaces. The files are RGB digital assets; no print color specification has been approved.

## Typography and shape

- **Alegreya Variable** carries paragraphs and longer game information.
- **Cinzel Decorative** is reserved for titles, chapter headings, and heraldic moments.
- **Pixelify Sans Variable** marks seeds, technical data, compact labels, and retro interface details.
- Controls and frames use crisp corners, stepped trim, fine double rules, and restrained inset light. Touch targets remain generous even when their outlines are angular.
- Text size, contrast, reduced motion, and sound levels remain player-adjustable.

## Procedural visual grammar

Visual definitions are local declarative content with stable IDs, families, motifs, palette roles, silhouettes, and seed offsets. Official content and installed mods flow through the same content-pack validation and override behavior.

The shared grammar supports these extensible families:

- Equipment and resources.
- Characters and creatures.
- Energies and effects.
- Buildings and terrain.
- Symbols and ornamentation.

The diorama generator composes seeded mountain profiles, clipped layered hills, tile fields, tree species, settlements, ruins, paths, water, time-of-day lighting, and ambient particles. The same content library produces original crisp SVG heraldry and sprites. Scene seeds and generator versions make results reproducible and inspectable.

### Rendering and motion

- `@thi.ng/geom` builds geometric profiles; Clipper2 merges overlapping landforms.
- Canvas 2D is the dependable offline renderer. PixiJS accelerates the diorama through WebGL when available and falls back to Canvas 2D when it is not.
- SVG.js builds the vector sprite grammar. SVGO optimizes generated install-time marks. Chroma.js derives perceptual ramps and checks semantic contrast.
- Anime.js drives codex transitions and small interface responses. Motion settings and system reduced-motion preferences are honored.
- Generated graphics remain content-side assets. Future screens may cache or rasterize them as their systems require.

### Audio

Tone.js synthesizes modal motifs, procedural music, interaction tones, and combat feedback locally. Music and effects have separate enable and volume settings. Audio begins after a player gesture, pauses with the app lifecycle, and requires no downloaded samples or network access.

## Shared game components

Reusable controls express the same visual language across gameplay: framed panels, primary and quiet actions, geometric switches, selectors, meters, glyphs, dialogs, tabs, and game-specific progress displays. Semantic HTML, keyboard focus, clear state labels, and touch-sized hit areas remain part of the component contract.

## Permanent player-facing showcase

The **Ateliê audiovisual** lives in Settings for every player. It can switch region and world light, accept or generate seeds, inspect all asset families, preview synthesized motifs, and compare palette roles. Its expandable advanced section shows the seed, generator version, active parameters, backend, frame time, FPS, particle count, and generation time. These details are not gated by developer mode.

## Product constraints

- Android is the target platform; core play and the full audiovisual toolkit work offline.
- The game and its content remain open source, DRM-free, mod-first, and player-owned.
- Mods extend the same data registries and rendering/audio recipes used by official content. Visual definitions do not execute arbitrary remote code or load remote assets.
- Meaningful complexity is preserved. Accessibility reduces needless friction without reducing the player's available choices.
- Existing gameplay layouts receive this shared identity; dedicated screen reconstruction remains a separate stage.
