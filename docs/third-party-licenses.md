# Third-party dependency and redistribution review

Reviewed on 2026-12-09 from the locked production dependency metadata and installed package manifests. The build produces an offline notice page at `public/licenses/third-party.html` with the package inventory and bundled license texts; the in-game **Settings → About → Third-party licenses** link opens that page.

## Direct production dependencies

| Package                              | Locked version | Declared license            |
| ------------------------------------ | -------------: | --------------------------- |
| `@capacitor-community/sqlite`        |          8.1.1 | MIT                         |
| `@capacitor/android`                 |          8.6.2 | MIT                         |
| `@capacitor/app`                     |          8.1.2 | MIT                         |
| `@capacitor/core`                    |          8.6.2 | MIT                         |
| `@capacitor/filesystem`              |          8.1.5 | MIT                         |
| `@capacitor/local-notifications`     |          8.3.1 | MIT                         |
| `@capacitor/share`                   |          8.0.3 | MIT                         |
| `@fontsource-variable/alegreya`      |          5.3.1 | OFL-1.1                     |
| `@fontsource-variable/pixelify-sans` |          5.3.1 | OFL-1.1                     |
| `@fontsource/cinzel-decorative`      |          5.3.1 | OFL-1.1                     |
| `@svgdotjs/svg.js`                   |          3.2.8 | MIT                         |
| `@thi.ng/geom`                       |         8.3.39 | Apache-2.0                  |
| `@thi.ng/random`                     |         4.1.54 | Apache-2.0                  |
| `animejs`                            |          5.0.1 | MIT                         |
| `chroma-js`                          |          3.3.0 | BSD-3-Clause AND Apache-2.0 |
| `clipper2-ts`                        |          3.0.0 | BSL-1.0                     |
| `jeep-sqlite`                        |          2.8.0 | MIT                         |
| `pixi.js`                            |         8.23.0 | MIT                         |
| `react`                              |         19.3.1 | MIT                         |
| `react-dom`                          |         19.3.1 | MIT                         |
| `sql.js`                             |         1.11.0 | MIT                         |
| `tone`                               |        15.1.22 | MIT                         |
| `wasmoon`                            |         1.16.0 | MIT                         |
| `zod`                                |          4.6.7 | MIT                         |

The locked production tree contained 110 package records at review time, including platform-specific optional packages. Every record supplied license metadata. The metadata expressions also include `MIT OR GPL-3.0-or-later` (an MIT option is available) and `MIT AND Zlib` (both notices are included). The generated notice page uses package-provided license files where present and names the SPDX expression and upstream source for compact archives that omit a license file. The lockfile is the version source for repeatable audits.

`sql.js` is pinned to 1.11.0 because `jeep-sqlite` ships a prebuilt Emscripten loader generated from that exact SQL.js release. The copied WebAssembly binary must match the loader's ABI; a newer semver-compatible SQL.js package produces a different import table and prevents the browser SQLite store from starting.

## Redistribution and forks

- MIT, ISC, BSD, Apache-2.0, 0BSD, and the available MIT option permit redistribution and modified forks subject to their included notice and license terms. Apache-2.0 also carries its patent-license and attribution conditions.
- `clipper2-ts` declares Boost Software License 1.0. It permits use, reproduction, distribution, execution, transmission, and derivative works; copies and derivatives must preserve its copyright and license grant. The license is listed as OSI-approved.
- The three bundled font packages declare SIL Open Font License 1.1. The font files can be embedded and redistributed with software when the copyright notice and OFL accompany them. The font itself must not be sold on its own; modified fonts must follow the reserved-name conditions. Eternity Realms bundles the unmodified font distributions.
- Procedural marks, sprites, terrain, particles, and synthesized tones are generated from Eternity Realms source code and data. This stage introduces no external art, sample library, or remote asset dependency.

The app build adds a local third-party notice page. Review the actual installed transitive versions and notices in the generated page when updating the lockfile. The project's own code remains MIT licensed.

## GSAP decision

GSAP is not installed or imported. The current GSAP “Standard No Charge” license is a no-charge use license with defined permitted uses and restrictions; it is not an OSI-approved open-source license. The product is an open-source game with redistributable builds and forks, and F-Droid requires the app and dependencies to be FLOSS. Anime.js now supplies both scene and interface animation roles. This avoids a license mismatch while retaining the required animation capability.

## F-Droid compatibility

The declared production dependency licenses reviewed here are permissive, OSI-approved FOSS licenses or provide a permissive FOSS option. No proprietary analytics, ads, tracking SDK, remote runtime, or account dependency was added. `npm audit --omit=dev` reported zero vulnerabilities during this review.

This is a license/dependency check, not an F-Droid listing approval. F-Droid also examines the complete Android build toolchain, source transparency, bundled assets, reproducibility, Android metadata, and the app's compliance with its inclusion policy. The published policy requires FOSS dependencies, redistribution rights for non-code assets, and source builds or approved trusted binaries. Recheck these details when preparing a listing or changing Gradle/Android dependencies.

## Primary references

- [F-Droid Inclusion Policy](https://f-droid.org/docs/Inclusion_Policy/)
- [F-Droid submission guide](https://f-droid.org/docs/Submitting_to_F-Droid_Quick_Start_Guide/)
- [GSAP Standard “No Charge” license](https://gsap.com/community/standard-license/)
- [OSI Boost Software License 1.0](https://opensource.org/license/BSL-1.0)
- [OSI SIL Open Font License 1.1](https://opensource.org/license/OFL-1.1)
- [OSI license directory](https://opensource.org/licenses)
