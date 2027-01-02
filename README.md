<div align="center">

<img src="public/assets/logo.svg" alt="NEO Radar" width="72"/>

# NEO Radar

**A real orbital-mechanics engine for tracking Near-Earth Objects.**

[![Node.js](https://img.shields.io/badge/Node.js-20+-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=flat-square&logo=express)](https://expressjs.com)
[![JPL DE421](https://img.shields.io/badge/Planets-JPL%20DE421-0033A0?style=flat-square)](https://ssd.jpl.nasa.gov/planets/eph_export.html)
[![NASA NeoWs](https://img.shields.io/badge/API-NASA%20NeoWs-FC3D21?style=flat-square&logo=nasa)](https://api.nasa.gov)
[![License](https://img.shields.io/badge/License-MIT-f0f4ff?style=flat-square)](LICENSE)

[**🔭 Open Radar →**](https://neoradar.space/) &nbsp;·&nbsp; [Methodology](https://neoradar.space/methodology) &nbsp;·&nbsp; [About the author](#author)


</div>

---

## 🗞️ Press & Recognition

- **[Jornal de Barueri](https://jornaldebarueri.com.br/cotidiano/aluno-de-barueri-cria-plataforma-inspirada-na-nasa-para-monitorar-asteroides)** — "Aluno de Barueri cria plataforma inspirada na NASA para monitorar asteroides" (Jul 2026)
- **[StartSe](https://www.instagram.com/p/DbdiWfjEUQD/)** — "Aos 17 anos, ele criou uma ferramenta com cálculo igual ao da NASA e já chamou atenção nos EUA" · 746k followers (Jul 2026)

---

## Table of Contents

- [What is NEO Radar?](#what-is-neo-radar)
- [Physics Engine](#physics-engine)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Data Pipeline](#data-pipeline)
- [Architecture](#architecture)
- [Getting Started](#getting-started)
- [Known Limitations](#known-limitations)
- [Author](#author)

---

## What is NEO Radar?

NEO Radar is a heliocentric orbital simulation engine that tracks real Near-Earth Objects. The 47 tracked asteroids (Minor Planet Center orbits) and 5 comets (JPL orbits with their non-gravitational forces) are integrated with a Bulirsch-Stoer N-body integrator against JPL's DE421 planetary ephemeris: the Sun with general relativity, all eight planets, the Moon and Pluto.

Every Earth pass it predicts is checked against JPL's close-approach database: over ten passes from 2011 to 2037 the worst miss-distance difference is 993 km, and Apophis on 13 April 2029 comes out at 37,922 km from Earth's centre against JPL's 38,011 km. The planets, Pluto, the Moon and Jupiter's large moons come from astronomy-engine (VSOP87 / ELP), the other 32 moons from JPL mean elements phase-anchored to JPL Horizons, and the sky from the Hipparcos catalogue.

Built as a flagship technical portfolio project. The methodology page documents every design decision in detail.

The catalog spans **47 high-fidelity NEOs**, the full **41,812-object MPC catalog**, **37 moons** at their real positions, **2 dwarf planets** (Ceres, Pluto), and **5 comets** with their dust and gas tails — all rendered with **1,585 real 3D shape models** sourced from NASA's Virtual Telescope for Asteroid Deflection (VTAD) database and community datasets.

---

## Physics Engine

<table>
<tr>
<td width="33%">

### 🔭 Kepler Solver
Newton-Raphson iteration on Kepler's equation.

`M = E − e·sin(E)`

Seed: `E₀ = M + e·sin(M)`  
Tolerance: `ε < 1e-12`  
Convergence: **3.4 iterations** mean across the 47-object high-fidelity catalog.

</td>
<td width="33%">

### ⚙️ N-body Integrator
Gragg-Bulirsch-Stoer against JPL DE421 (`scripts/ephem/`).

`a = −GM☉r/r³(1+1PN) + Σₚ GMₚ[(rₚ−r)/|rₚ−r|³ − rₚ/rₚ³] + A_NG`

Δt range: `17 s → 2 days`  
Tolerance: `1e-13` (relative)  
Output: osculating segments (< 3,000 km) + Earth-pass tables (~1 km).

</td>
<td width="33%">

### 📐 Uncertainty Band
Estimated from the MPC uncertainty parameter U.

±3σ along the orbit, grown linearly from the last observation (U bounds the in-orbit runoff after 10 years). A few hundred km for well-observed objects; about a million km for 2000 SG344. A lower bound near planetary encounters.

</td>
</tr>
</table>

### Reference Frame

All state vectors live in a **heliocentric ecliptic J2000** frame — position in AU, mass in M☉, time in days since J2000.0. This makes the gravitational constant exact: `G = 4π²`. ICRF vectors from JPL Horizons are rotated once at cache load (23.4° obliquity, x-axis).

### Gravitational Bodies

The tracked objects feel the Sun (with the first post-Newtonian correction) and ten bodies placed by JPL DE421, with DE421's own GM values:

| Body | GM (AU³/d²) | Note |
|---|---|---|
| Sun | 2.959122 × 10⁻⁴ | Primary, plus 1PN relativity |
| Mercury, Venus | 4.91 × 10⁻¹¹, 7.24 × 10⁻¹⁰ | |
| Earth, Moon | 8.89 × 10⁻¹⁰, 1.09 × 10⁻¹¹ | Separate bodies (Earth/Moon mass ratio 81.3) |
| Mars | 9.55 × 10⁻¹¹ | |
| Jupiter, Saturn | 2.83 × 10⁻⁷, 8.46 × 10⁻⁸ | Systems (planet + moons) |
| Uranus, Neptune, Pluto | 1.29 × 10⁻⁸, 1.52 × 10⁻⁸, 2.18 × 10⁻¹² | Systems |

Comets add JPL's non-gravitational acceleration (A1, A2, A3, DT on the Marsden water-ice curve).

---

## Features

<table>
<tr>
<td width="50%">

**🌍 Heliocentric Visualizer**  
Full orbital canvas — Sun at center, Kepler-solved ellipses, real simulation clock ticking in days. Timestep slider from 0.001 to 365 d/s on a log scale. Playback from ×0.125 to ×8.

**🪐 All 8 Planetary Orbits**  
Full orbital ellipses for all 8 planets rendered on canvas. Individual planet toggles and master show/hide for orbits and planets separately. Default: Earth, Jupiter, Saturn, Uranus, Neptune ON.

**🔭 Planetary Alignment Detector**  
Detects upcoming conjunctions (≤ 15° angular separation) for all tracked planet pairs over the next 12 months. Active conjunctions draw dashed lines and glow effects on canvas. "Jump to alignment" sets the sim clock instantly.

**🖱️ Free Pan + Zoom**  
Click-drag to pan anywhere on the canvas. Scroll-wheel to zoom. Double-click to reset pan. Full touch support (pinch-zoom + drag-pan unified with mouse state).

**🌌 41,812 MPC Catalog Asteroids**  
Full Minor Planet Center catalog rendered as a background layer with real Keplerian positions and Laplace-Lagrange secular perturbation. Color-coded by orbital class: Aten, Apollo, Amor. Toggleable. Loaded from local JSON cache.

**🎯 Full Physical Dossier**  
Click any object — from either the 47 high-fidelity objects or the 41,812 MPC catalog — for an instant dossier: Keplerian elements, MOID, Tisserand parameter, diameter estimates (3 albedo scenarios), impact energy in Mt TNT, Monte Carlo close-approach uncertainty (N=64), JPL Small-Body Database enrichment, and miss-distance context (LEO → GEO → Moon).

**🎥 Free-Orbit Perspective Camera**  
Drag to orbit, shift+drag to pan, scroll to zoom — same feel as NASA's Eyes on Asteroids.

**🎬 Cinematic Focus Mode**  
Camera follow, auto-rotate, and a smooth dolly transition when focusing any object.

**🌙 20 Moons**  
Real orbital mechanics and 3D models — Phobos, Io, Mimas, Enceladus, and others.

**☄️ 5 Comets**  
Particle-based dual tail simulation (dust + ion) with gradual activation by solar distance.

</td>
<td width="50%">

**📡 Real Data, Checked**  
Orbits from the Minor Planet Center, sizes, spins and masses from JPL SBDB, impact monitoring from JPL Sentry, live passes from NASA NeoWs. The N-body build checks its close approaches against JPL's and the test suite fails if they drift past 1,000 km.

**📊 Methodology Documentation**  
Full physics documentation at `/methodology` — equations typeset, Newton-Raphson code with convergence chart, RK4 step controller, architecture diagram, and known limitations listed honestly.

**🔍 Search & Filter**  
Search by name or designation. Filter by risk level: SAFE / MONITOR / CAUTION / HAZARDOUS. Sorted by next close approach distance.

**📏 Dynamic Scale Bar**  
Live scale indicator at the canvas edge shows AU distance in round numbers, auto-updating on zoom. Covers 0.01 AU (zoomed in) to 100 AU (zoomed out).

**🌐 Planet Hover Tooltips**  
Hover any planet to see its heliocentric distance (AU), orbital period, and current orbital speed (km/s via vis-viva equation).

**🪐 Jupiter Perturbation Toggle**  
Enable or disable Jupiter's gravitational pull in real time. The uncertainty cone widens visibly on Jupiter-flyby trajectories — the gravitational keyhole effect, shown honestly.

**🪐 Ceres & Pluto**  
Dwarf planets with real orbital elements and 3D models.

**🪨 The Ground of Real Asteroids**  
Bennu, Ryugu, Itokawa and Eros with the shape their probes measured, down to the stones. And Apophis on 13 April 2029, seen from the asteroid itself.

**🗿 1,585 3D Shape Models**  
Asteroids, moons, dwarf planets, and comets — sourced from NASA VTAD and community datasets.

**📜 MIT License**  
Open source and free to use, modify, and learn from.

</td>
</tr>
</table>

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| Runtime | Node.js 20+ | Server |
| Framework | Express 4 | Routing, middleware |
| Views | EJS | Server-side templating |
| Physics | Vanilla JS (`src/physics/`) | Kepler, Bulirsch-Stoer N-body, MOID, zero DOM deps |
| Renderer | Three.js (`src/renderer/`) | WebGL solar system, zero physics deps |
| Cache | SQLite (`better-sqlite3`) | Ephemeris cache, 14h TTL |
| Data | JPL DE421, MPC, JPL Horizons, NASA NeoWs | Planet ephemeris, orbits, validation, live feed |
| Security | Helmet | CSP, security headers |
| Deploy | — | — |

---

## Data Pipeline

```
MPC MPCORB (src/data/nea_mpc.txt)      JPL SBDB (comets, Ceres, sizes)      JPL DE421 (jplephem)
        │                                        │                                   │
        └──────────────► scripts/ephem/build.js ◄┴──── scripts/ephem/de421_tables.py ┘
                           Bulirsch-Stoer N-body, 1990-2100
                           checked against JPL close-approach data
                                        │
                                        ▼
                         public/data/ephem.json  (osculating segments,
                                        │          Earth-pass tables, approaches)
              ┌─────────────────────────┴──────────────────────────┐
              ▼                                                    ▼
   server: src/data/catalog.js                       page: public/js/trajectory.js
   (today's orbit, next pass, MOID, hazard class)    (plays the trajectories back)
```

Rebuild the trajectories (only needed when the orbits are updated):

```bash
pip install jplephem de421
python3 scripts/ephem/de421_tables.py .cache/de421 2436934.5 2488434.5
node scripts/ephem/build.js
```

---

## Architecture

The single most important architectural decision in NEO Radar: **the physics engine and the rendering layer never share code.**

```
src/physics/          ← PURE module — zero DOM, zero canvas, zero fetch
  kepler.js           Newton-Raphson Kepler solver + trace mode
  integrator.js       RK4 + adaptive timestep N-body integrator
  bodies.js           gravitational constants + keplerToCartesian
  uncertainty.js      Monte Carlo covariance propagation (N=256)
  ephemeris.js        J2000 planet positions vs time (all 8 planets)
  secular.js          Laplace-Lagrange secular perturbation rates (Jupiter + Saturn)
  rings.js            Saturn's rings: optical depth profile, shear, size laws, wakes
  heliosphere.js      solar wind along the radius, current sheet, edges of the heliosphere
  rocks.js            pole and rotation of Bennu, Ryugu, Itokawa and Eros; tumbling of Apophis
  derive.js           orbital derived quantities — MOID, Tisserand, diameter, impact energy
  promote.js          on-demand RK4 N-body promotion + Monte Carlo close-approach (N=64)

        │  frozen State[] arrays — never shared code  │

src/renderer/         ← zero physics dependencies
  canvas2d.js         heliocentric Canvas2D renderer
  rock.js             asteroids up close: measured shape, photographs, shadows
  heliosphere.js      solar wind, current sheet, termination shock, heliopause
  probes.js           Voyagers, Pioneers and New Horizons in 3D

src/data/
  catalog.js          47-object high-fidelity NEO catalog with full Keplerian elements
  parseMPC.js         MPC MPCORB.DES fixed-width parser (41,812 NEAs)
  seedMPC.js          MPC catalog seed → local JSON/SQLite cache

scripts/
  benchmark.js        50-year accuracy table (node scripts/benchmark.js)
  buildRingProfile.js Cassini UVIS profile (NASA PDS) → public/data/saturn-rings.bin
  buildRingBoulders.js ring block shapes and textures (procedural)
  helio/              solar wind since 1963, solar field since 1976, probe paths → public/assets/helio
  rocks/              shapes and photographs of the asteroids → public/assets/ast
  maps/moons.py       maps of the 19 moons

tests/
  physics.test.js     19 unit tests (node --test)
```

Routes import from `api/` and `src/data/` and pass plain data objects to views. Views contain zero business logic. Physics is computed server-side; results are embedded as JSON in the page at render time.

---

## Getting Started

### Prerequisites
- Node.js 20+
- NASA API key → [api.nasa.gov](https://api.nasa.gov)

### Installation

```bash
git clone https://github.com/azpeeen/neo-radar.git
cd neo-radar
npm install
```

### Environment

```bash
cp .env.example .env
```

```env
NASA_API_KEY=your_key_here
PORT=3000
```

### Run

```bash
npm start          # production
npm run dev        # hot-reload (Node --watch)
npm test           # 19-test physics suite
npm run bench:fast # fast benchmark (3 objects, ~10 s)
npm run benchmark  # full benchmark (47 objects, ~2 min)
```

Server starts at `http://localhost:3000`.

**Shareable deep links:**  
`/radar?focus=99942&date=2029-04-13` — Radar focused on Apophis at its 2029 close approach.

---

## Changelog

The short version for visitors is at [`/updates`](https://neoradar.space/updates). It reads `src/data/releases.js`, and so do the pop-up and the version in the header: to announce an update, add an entry at the top of that file and deploy. The pop-up opens once per browser and never again after it is dismissed (`public/js/whatsnew.js`).

### v4.5 *(2026-12-27)*: the real solar wind, out to where it ends
- Solar wind for any date since 27 November 1963 (`src/physics/heliosphere.js`, `src/renderer/heliosphere.js`, `public/js/heliopage.js`, `public/js/helioworker.js`): speed and density at the Earth every 3 hours from NASA/SPDF OMNI, carried around the Sun by its rotation and along the radius with the upwind extrapolation of Riley & Lionello (2011), with mass conserved. The last weeks come from `GET /api/solarwind/recent`, which gathers OMNI, ACE and NOAA real time on its own and keeps them in `.cache/helio.json`
- Checked against probes the model never saw: from 5 to 80 AU the average speed is within 9% of what Voyager 2 measured between 1977 and 2007. In 1993-98 the Sun was quiet and Voyager 2 was 8° to 18° south of its equator: it met faster wind than the Earth, and the model is 13% short. Day by day the correlation is 0.3 to 0.6
- Heliospheric current sheet in 3D: potential field with the source surface at 2.5 solar radii from the harmonics of the Wilcox Solar Observatory (1976 to 2025) and from GONG maps after that, the last one updated every 6 hours. The side of the sheet the Earth is on agrees with the field measured here 81% of the time over 50 years
- Heliosphere: termination shock as the sphere of McComas et al. (2019), heliopause as Parker's (1961) source in a uniform wind through the crossings of Voyager 1 (121.6 AU) and Voyager 2 (119.0 AU). 113 AU at the nose and 140 to 187 AU around it, against 110 to 120 and 160 to 180 measured by IBEX (Reisenfeld et al. 2021), which was not used. Interstellar wind at 25.4 km/s from ecliptic (255.7°, 5.1°)
- Voyager 1 and 2, Pioneer 10 and 11, New Horizons: paths from JPL Horizons, 14 KB for all five
- Eclipses everywhere (`src/renderer/shadows.js`, `src/physics/shadows.js`): per-pixel share of the Sun hidden by up to four bodies, with limb darkening. Moons on planets, planets on moons, moons on moons, the Moon on the Earth with the outline of its shadow. `tests/shadows.test.js` checks the triple shadow on Jupiter of 24 January 2015 (within a minute)
- The sky (`src/renderer/sky.js`): 61,293 stars from ESA's Hipparcos catalogue (V < 8.5) moved to 2026.5, each a round spot with its real light and the color of its B-V, over the Milky Way that Gaia saw (NASA's Scientific Visualization Studio, Deep Star Maps 2020; data ESA/Gaia/DPAC). Same lens as the planets, so a planet stands in front of the right stars. `scripts/sky/build.py` makes both files (0.8 MB)
- Comets at their real size, from the whole tail (tens of millions of km) down to the nucleus (a few km): a curved fan of dust, straight blue rays of gas, a coma whose light falls as 1/distance at every scale, and jets on the side in sunlight. The panel says when each one has a tail next. Moons under 180 km in radius are at their real size too
- The probes in 3D (`src/renderer/probes.js`): NASA/JPL-Caltech VTAD models, in metres, antenna on the Earth, turning at their last known rate (`scripts/buildProbes.mjs`, 2 MB, loaded only out there). On the map they are markers; up close they are at their real size. Pioneer 11 uses the model of its twin, Pioneer 10. The roll of the Voyagers about the antenna is not known here, and the light is far brighter than the Sun is out there
- The view from a probe: the camera sits on it and only turns, with a lens up to 600 times, stars at the same scale and planets as points. The panel gives the strength of sunlight there, the Sun against our full Moon, the constellation it is in and how far the Earth is from it. For Voyager 1 there is a button to 14 February 1990, 04:48 UTC, when it took the Pale Blue Dot. Positions are for the instant on the clock: the hours light needs to get there are not taken off
- The Earth's magnetosphere uses the wind measured on the date of the clock, not only the live one
- Fixed: NOAA removed `/products/solar-wind/`, so the live wind had been silently off. Now from `/json/rtsw/` (SOLAR-1, ACE, IMAP)
- Sidebar: the eight planets and the Moon, and a dots button from which the rest flies out. Solar wind, heliosphere and probes also in the search
- `scripts/helio/build.js` rebuilds the data files; `tests/heliosphere.test.js`, `tests/solarwind.test.js`

### v4.4 *(2026-12-27)*: down to the stones of real asteroids
- Bennu, Ryugu, Itokawa and Eros with the shape their probes measured, from the whole body to a few meters over the ground (`src/renderer/rock.js`, `public/js/rockworker.js`, `public/js/rockpage.js`). Bennu: OSIRIS-REx laser altimeter, one height every 40 cm, and photographs at 10 cm per pixel. Ryugu: Hayabusa2, 70 cm and 35 cm. Itokawa (60 cm) and Eros (37 m): Gaskell models made from the pictures of Hayabusa and NEAR Shoemaker
- Each body is six square grids that wrap it like the sides of a cube, cut in squares that split as you get closer. Two shadow maps from the Sun, one for the whole body and one for the ground around you. On Bennu and Ryugu the relief finer than the measured shape is read from the shading of the photographs
- Rotation from the missions' own SPICE files (`src/physics/rocks.js`), so each one is turned the way it is now. 107 names from the IAU gazetteer. If it is night at the place you pick, the clock moves to its next morning
- Apophis on 13 April 2029, seen from Apophis (`/radar?go=apophis2029`): our own integrated path, tumbling with the two periods of Lee et al. 2022, real size of the Earth in its sky. From outside, the path with our gravity and without it. Local altitude, direction and brightness if you share your location
- The moons: all 19 had a picture of the whole disc wrapped around the ball, which left a hole at the pole. Now each has its map (`scripts/maps/moons.py`), a round edge, and longitude 0 toward its planet. The ones with a 3D shape (Io, Iapetus and others) were drawn at 58% of their size, and moons under 640 km in radius grew when you visited them: now both are at their real size. Titan has its haze
- What is not data: stones under 10 cm on Bennu, under 1 m on Ryugu, under 2 m on Itokawa and under 50 m on Eros are drawn. There is no photo map of Itokawa and Eros, so their color is even. The ground of Apophis is an illustration over a radar shape, and nobody knows how it will be turned that day. Half of Triton and of the moons of Uranus was never photographed: that half is filled in smooth
- `scripts/rocks` rebuilds the files from what the missions published. `tests/rocks.test.js` checks the days, the tumbling, the sizes, and that craters named by the IAU fall on hollows of each shape

### v4.3 *(2026-12-27)*: a new radar, with time in your hands
- The interface of the radar was rebuilt: `views/partials/hud.ejs` (markup), `public/css/hud.css`, `public/js/hudpage.js`. The sky fills the window; the sidebar, the corner readouts and the legend are gone. The 700 lines of styles inside `radar.ejs` went with them
- Time ruler: drag, flick, pinch, wheel or arrow keys. Ticks from 10 minutes to decades in the chosen time zone, events from `/api/events` marked on it, close passes of the selected asteroid, a date field, speeds from real time to a year per second
- During an event the ruler turns into its clock: share of the Sun covered at your location, share of the Moon in the shadow. Standing on the Moon it shows day and night of that spot
- The selected asteroid is open text tied to its dot by a line, with its pass on a scale against TV satellites and the Moon. Only its orbit is lit, as a white wake that fades the way it came from; the other 46 are a switch away
- Names on the map never overlap and stay out from under the interface
- `H` hides everything but the sky (also `/radar?hud=off`), `?` lists every shortcut. New keys: arrows, `N`, `E`, `L`
- On touch screens a tap on one of the 41,000 dots names it instead of covering the screen with its dossier
- Fixed: the dossier link of the selected asteroid always opened Apophis. The "Orbit Trails" switch did nothing and was removed
- Archivo (SIL OFL) self hosted. `tests/hud.test.js`

### v4.2 *(2026-12-27)*: the real Moon, and everything about to happen in the sky
- The Moon as one displaced mesh from the full disc to a few meters over the ground (`src/renderer/moon.js`). Relief: SLDEM2015 and LOLA, 8 samples per degree for the globe and tiles of 64 to 512 per degree (59 m) around the camera. `GET /api/moon/relief/:ppd/:y/:x` cuts them on demand out of the files at imbrium.mit.edu with one multi-range request each, and keeps them in `.cache/moon` (at most 2,500 tiles, about 200 MB). `public/js/moonworker.js` unpacks them off the main thread
- Shadows by marching each pixel through the relief toward the Sun, with the penumbra of its real size. Lunar-Lambert photometry, earthshine that follows the Earth's phase, lunar eclipses computed per pixel, exposure that adapts
- LROC color, Kaguya photographs (NASA Moon Trek tiles) down to 20 m, LRO photographs at 65 cm for the six Apollo sites, and a model of the descent stage at its real position with its own shadow
- Orientation from the IAU rotation model, wobble included: within 0.0064 degrees of JPL Horizons on 19 dates. 2,023 names from the IAU gazetteer. Click for name, height and Sun; double-click to go down; lenses of 1x, 3x and 8x; Earthrise from the height of Apollo 8
- Live events (`src/data/events.js`, `GET /api/events`): solar and lunar eclipses with their path and contacts, phases, conjunctions, oppositions, seasons, 13 meteor showers (IMO), close approaches (JPL CNEOS) with the exact path from Horizons. Countdown on the radar, time slider, local circumstances from the browser's location, and a link per event (`/radar?event=sun-2027-02-06`)
- Two new live feeds: every meteor the Global Meteor Network measured in the last day it published, replayed at its own time of day, and CNEOS fireballs
- Fixed: a cache folder that lost its files but kept its index asked for the missing file forever. Now the feed downloads it again
- What is not data about the Moon: craters under about 10 m, except in the Apollo photographs. What is not data about the events: how many meteors a shower draws
- `scripts/buildMoon.mjs` rebuilds the still maps and the names. `tests/moon.test.js` checks orientation against Horizons, light during the 2028 eclipse and the relief; `tests/events.test.js` checks eclipses against the NASA catalog and showers against the IMO calendar

### v4.1 *(2026-12-26)*: a live Earth, a real Sun, and Saturn's rings down to the ice
- Saturn's rings drawn from Cassini data: the optical depth measured by UVIS (Beta Centauri occultation, 2008, PDS volume COUVIS_8001), one sample per km from the C ring to the F ring, 66,304 in all. The old ring image had the Encke gap about 3,300 km too close to the planet, which left the moon Pan outside the A ring instead of in its gap
- Reflected and transmitted light follow from that optical depth (single scattering): lit and unlit faces, the globe's shadow on the rings, the rings' shadow on the globe, the globe seen through the C ring
- Zoom continuously from the whole planet to 3 m from the ice. Particle sizes and numbers follow the size laws from the Cassini and Voyager occultations (Miller et al. 2023), the local optical depth decides how many there are, and they drift with the real Keplerian shear. Self-gravity wakes have the Toomre spacing (~50 m) and trailing angle Cassini measured. Press R, or point at the rings and scroll
- What is not data: the shape of each block (no camera has resolved a ring particle), collisions between them, and the exact position of any single one
- Fixed: moving sideways close to the ice made the blocks jump, because the patch they are placed with stretched with the local optical depth
- Zoom to cursor is exact: the point under the cursor stays there. Before, it slid 217 px in five wheel steps
- Select area (Z): drag a box over the cloud, the camera flies there, and every asteroid inside is highlighted, named and listed. Click one to focus it. Suggested by Millennium Twain
- The Sun computed per pixel instead of a picture: granules of ~1,100 km, limb darkening per colour (Hestroffer & Magnan 1998), umbra and penumbra, faculae, chromosphere, prominences and a corona with the measured K-corona profile (Baumbach). Carrington rotation, tilted 7.25 degrees
- Real sunspots: NOAA's list of active regions (`GET /api/sunspots`, refreshed hourly) for the last 30 days, moved by differential rotation. Other dates get a statistical Sun that follows the 11-year cycle, and the panel says which one you are looking at
- Focus on the Sun: double-click, F, or search. The wheel goes down to 8,300 km above the surface
- Light shafts when a body covers the Sun, and rings that light up against it. The shafts are a lens and dust effect: empty space does not do that
- What is not data about the Sun: the arrangement of spots inside each region (NOAA gives position, area and count), each granule and each prominence. The corona is drawn far brighter than it is, or the disc would hide it, and the granules move faster than real time
- The live Earth, one ray-traced ellipsoid (`src/renderer/earth.js`). Clouds: NOAA's hourly mosaic of the geostationary satellites (GMGSI), turned into cloud amount and height on the server and carried to the present minute by the GFS wind. Weather, snow, sea ice and sea state: GFS 0.25 degrees. Aurora: OVATION. Lightning: GOES GLM, flash by flash. City lights, moonlight from the real Moon, solar eclipses, single-scattering air. Up close, NASA GIBS tiles at 500 m and the satellites' own 1-2 km pictures
- Layers for temperature, rain and wind, earthquakes (USGS), cyclones (GDACS), volcanoes (NASA EONET), fires (NASA FIRMS). Click the globe for the weather at that point
- Every active satellite (17,001 today) on SGP4 from CelesTrak elements, in a Web Worker. Hover for the name, double-click or search to ride along. The Space Station (key I) flies on NASA's trajectory or the latest tracking data, whichever is fresher, with NASA's own 3D model (reduced from 96 to 8 MB by `scripts/buildISS.mjs`) and its arrays turned to the Sun
- The feeds live in `src/data/live` and `GET /api/earth/*`. They refresh on demand, never on a timer, and keep the last good copy in `.cache/earth`. New dependencies: `jsfive` (reads netCDF-4) and `satellite.js` (SGP4, bundled in `public/js/vendor`)
- Fixed: the globe was 0.09 degrees behind the real rotation (10 km at the equator). Greenwich now follows the IAU 2000 Earth rotation angle
- What is not data about the Earth: the ground is Blue Marble (2004) tinted to the month, city lights are from 2016, lightning is missing where no public camera sees it (Europe, Africa, Asia), cloud detail finer than the pictures is drawn, satellites other than the Station have a generic shape
- `tests/earth.test.js`: sidereal time and SGP4 against published vectors, the GRIB2 reader against ecCodes, geodesy, shadow, array joints and the cloud retrieval
- `tests/sun.test.js`: Carrington longitude against Meeus and against NOAA's own, spot areas, the feed parser and the cycle
- `tests/rings.test.js`: ring edges against the PDS table, periods against Pan, Daphnis and Atlas, size laws against the optical depth, and the zoom anchor

### v4.0 *(2026-12-16)*: a mirror of the real sky
- 47 real asteroids (MPC orbits) and 5 comets (JPL orbits with non-gravitational forces) integrated with Bulirsch-Stoer against JPL DE421; close approaches checked against JPL CAD (worst 993 km over 10 passes)
- Planets, Pluto, the Moon and the Galilean moons from astronomy-engine, with real inclinations; 32 more moons from JPL mean elements anchored to Horizons
- Real Hipparcos sky (5,044 stars to V = 6), planetary flattening, the rings of Jupiter, Uranus and Neptune
- Comet activity from the water-sublimation curve and each comet's production rate
- Dossier: real approach tables, precise MOID, impact energy at the real impact speed, sizes from JPL SBDB, hazard class from Sentry and the PHA rule
- Honest uncertainty band (MPC U parameter) and texts that match the code

### v4.0, physics-first magnetic fields
- Magnetic field view rebuilt on a computed field: published internal models (IGRF-14, JRM33, Cassini 11, AH5, O8, Anderson 2012, Kivelson 2002), Jupiter's Con2020 magnetodisc and Saturn's ring current, a tail current set by pressure balance, and magnetopause currents solved numerically (B·n = 0)
- Field lines integrated with Dormand-Prince 5(4) in a Web Worker; closed or open is an output, and auroral ovals, dip poles and moon footprints (Io, Europa, Ganymede, Enceladus, Triton) are read off the traces
- Dayside reconnection computed at the magnetopause: magnetic shear against the draped IMF, onset by the Swisdak et al. 2010 diamagnetic condition and the sheath flow, closed field between the cusps only, Cassak-Shay 2007 rate along the X-line, scaled once to Earth's measured rate (Milan et al. 2012)
- Open flux carried through time (dΦ/dt = Φ_D − Φ/τ, stepped exactly between solutions, warmed up from the last 4τ on a fresh view); it fills the outer tail lobes, and the open lines drawn in the tail are seeded where it crosses the tail cut, one per equal share
- Uranus (and Neptune) open and close once a rotation as the tilted field swings against the solar wind, the "switch" of Cao & Paty 2017; the panel shows the reconnection voltage, the shear, the open flux and whether the magnetosphere is open or closed
- Magnetopause and bow shock sized by the solar wind at each planet's real distance (Shue 1998, Rutala 2025, Kanani 2010, Chapman-Ferraro); Earth uses the wind measured at L1 in live mode (`GET /api/solarwind`: NOAA SWPC, minute by minute, from the spacecraft it marks as active: SOLAR-1, ACE or IMAP)
- Planets oriented with the IAU WGCCRE 2015 poles and prime meridians (Uranus at the Lamy et al. 2025 period), and placed at their real orbital longitudes (JPL approximate elements); before, the poles all leaned toward +X and the phases were arbitrary
- `tests/magnetosphere.test.js`: harmonics, Con2020, orientation, boundary laws, dipole tracing, ∇·B, Earth/Jupiter/Ganymede solutions, Earth's reconnection against Milan et al., the open-flux budget, and the Uranus switch

### v3.0 *(2026-06-04)*
- 41,812 MPC catalog asteroids with real Keplerian positions, color-coded by orbital class
- Laplace-Lagrange secular perturbation for catalog layer — Jupiter + Saturn, O(1) per frame
- Click any catalog asteroid to promote to full RK4 N-body integration on demand
- Full physical dossier: MOID, Tisserand parameter, diameter (3 albedo scenarios), impact energy in Mt TNT
- JPL Small-Body Database enrichment per asteroid (discovery date, albedo, spectral class)
- Monte Carlo close-approach uncertainty propagation (N=64) for promoted asteroids
- Spatial hash grid for O(1) hover detection across 41k+ canvas points
- `GET /api/asteroids/bulk` and `GET /api/asteroid/:designation` endpoints
- `GET /api/asteroid/:designation/trajectory?jd=<JD>` — full RK4 promotion server-side

### v2.0 *(2026-06-03)*
- Added Uranus and Neptune to N-body physics (JPL DE430 elements)
- Full planetary orbit visualization for all 8 planets with individual toggles
- Planetary conjunction / alignment detector — upcoming events listed in the radar
- Active conjunctions drawn on canvas with dashed lines and glow effects
- Free-pan mouse drag (click-drag to pan, double-click to reset)
- Planet hover tooltips with heliocentric distance, period, and vis-viva speed
- Dynamic scale bar indicator auto-updating on zoom

### v1.0 *(2026-05-27)*
- Initial release

---

## Known Limitations

What is still approximate:

| Effect | Notes |
|---|---|
| Yarkovsky / radiation pressure | Not modelled for asteroids. For metre-size objects (2010 RF12, 2023 BU) it can move the decades-ahead nominal by 10⁵ km; JPL Sentry's figures include it, the integration does not. |
| Asteroid perturbers | Ceres, Vesta, Pallas and the other big asteroids are not perturbers. Small effect over decades. |
| Earth's oblateness | Earth is a point mass in the integration; matters only inside a few Earth radii. |
| Inner-planet ephemeris in the page | astronomy-engine (truncated VSOP87) is 500-4,000 km from DE421 for Mercury..Mars. Close Earth passes use the integrated geocentric table, so they stay exact relative to the drawn Earth. |
| Moons | 32 moons use mean elements anchored to Horizons for 2026-2027; resonant moons (Mimas, Hyperion) drift a few degrees per decade away from that. |
| Solar wind away from the Earth | Extrapolated from what passes here. Streams that only touch other latitudes, and storms launched to the far side, are missing. |
| Shape of the heliosphere | Fixed in time. The real edges move several AU with the solar cycle, and the tail beyond 350 AU has not been measured. |
| Uncertainty | No covariance: the band is an MPC-U estimate, not a Monte-Carlo cloud. |

---

## Accuracy

Predicted Earth passes vs JPL's close-approach database (`node scripts/ephem/build.js` prints this table; `tests/trajectory.test.js` enforces < 1,000 km):

| Object | JPL date (UTC) | JPL distance | NEO Radar | Difference |
|---|---|---|---|---|
| Apophis | 2029-04-13 21:46 | 38,011 km | 37,922 km | −89 km |
| 1999 AN10 | 2027-08-07 07:11 | 389,855 km | 389,829 km | −26 km |
| 2001 WN5 | 2028-06-26 05:23 | 248,711 km | 248,760 km | +49 km |
| Duende (2012 DA14) | 2013-02-15 19:26 | 34,053 km | 34,136 km | +83 km |
| 2005 YU55 | 2011-11-08 23:29 | 324,931 km | 325,043 km | +112 km |
| Florence | 2017-09-01 12:06 | 7,066,521 km | 7,066,473 km | −48 km |
| 1998 OR2 | 2020-04-29 09:56 | 6,290,365 km | 6,290,451 km | +86 km |
| 1994 PC1 | 2022-01-18 21:51 | 1,981,477 km | 1,981,593 km | +116 km |
| Bennu | 2037-02-11 13:28 | 14,767,318 km | 14,768,312 km | +993 km |
| Ryugu | 2033-12-21 05:53 | 7,097,562 km | 7,097,641 km | +78 km |

Times agree within 2 minutes and speeds within 4 m/s. A Kepler-only orbit started from the same 2026 state misses Apophis's 2029 position by about 97,000 km.

The comets land on their real perihelia: Halley 2061-07-28, 67P 2021-11-02 and 2028-04-09, 81P 2022-12-15, 103P 2023-10-12, 9P 2022-03-04.

### Older benchmark (the RK4 engine used for MPC catalog promotion)

#### N-body vs 2-body divergence (50 years, 3 objects)

```
══════════════════════════════════════════════════════════════════
  NEO RADAR — Orbital Accuracy Benchmark
  Propagation: 50 yr · Output: 30 d · ε = 1e-10 AU

  Validating Apophis period … T = 0.8859 yr  (drift after 1 rev: 158,566 km)

  Object               N-body vs 2-body (RMS)   Max Δ           ΔE (%)
  ─────────────────────────────────────────────────────────────────
  Apophis                        7.372 M km      29.968 M km   3.72e-8
  2024 YR4                     211.919 M km     569.912 M km   5.01e-8
  Bennu                        147.258 M km     294.542 M km   4.75e-8

  Mean energy conservation error: 4.49e-8 %
══════════════════════════════════════════════════════════════════
```

**Interpreting:** M km deviations are 50-year *accumulated* Jupiter/Saturn perturbations. Energy conservation at 3.72 × 10⁻⁸ % proves the integrator is Hamiltonian-stable.

---

## Author

<div align="center">

**Davi Martins** — [@azpeeen](https://github.com/azpeeen) · [contact@neoradar.space](mailto:contact@neoradar.space)

Full-stack developer and co-founder of [Inova](https://inova-rouge.vercel.app).  
Building systems of complexity disproportionate to age and context.

</div>
