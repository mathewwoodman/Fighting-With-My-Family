# Fighting With My Family

A 2D family fighting game built with HTML5 Canvas, a fixed **60 Hz** combat engine, Web Audio SFX/music, and custom pixel-art sprites and stages. Plays in a desktop browser, on mobile via touch controls, with Xbox controllers, or packaged as an offline Android APK via Capacitor.

## Play Locally

Serve the repo with any static HTTP server (needed for ES modules and `fetch` of sprite manifests):

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. You can also host the repository directly on **GitHub Pages**.

## Roster & Stages

**10 family fighters:**

| Fighter | Archetype |
|---|---|
| Mat | All-Rounder |
| Britt | Zoner |
| Robin | Speedster (double air jump) |
| Dale | Power Tank |
| Janice | Speedster (air dash) |
| Andrew | Zoner |
| Paul | All-Rounder |
| Catherine | Companion / Sustain |
| Sebastian | Precision Sniper |
| Amelia | Gadget / Trap Mixup |

**3 parallax stages:**
- **Dunham Croft**
- **Princess Cays**
- **Sheringham**

## Game Modes

- **Arcade Mode** — Best-of-3 ladder through the roster across all 3 stages (`Easy`, `Normal`, `Hard`).
- **2P Versus** — Local head-to-head on a shared keyboard and/or up to 2 Xbox controllers (with mirror-match tinting when both players pick the same fighter).
- **Training Mode** — Hitbox/hurtbox/pushbox overlay (`Tab`), frame data readout (Startup / Active / Recovery / Advantage), Auto Heal, Max Super, and Dummy AI (`Stand`, `Crouch`, `Block All`, `Jump`, `CPU Fight`).
- **CPU Demo** — Pick any two fighters to watch, or let the title screen sit idle to start attract mode.

## Controls

Tap-jump is **off** so `Up + Special` stays clean. Dedicated Jump is separate.

### Keyboard

| Action | Player 1 (or Solo) | Player 2 (2P Versus) |
|---|---|---|
| Move / Aim / Crouch | `W` `A` `S` `D` | `↑` `←` `↓` `→` |
| Jump | `Space` | `Num0` / `M` |
| Physical Attack (hold + dir = Charge) | `1` / `F` | `Num1` / `J` |
| Special Attack (+ dir = N / S / U / D) | `2` / `H` | `Num2` / `L` |
| Shield / Physical Parry | `Left Shift` / `C` / `K` | `Right Shift` / `U` |
| Spot / Roll / Air Dodge | `Shield` + `↓` / `←→` | `Shield` + `↓` / `←→` |
| Throw / Grab | `3` / `E` | `Num3` / `N` |
| EX Modifier (hold + Special) | `X` / `Z` | `Num+` / `O` |
| Ultimate / Super (100% meter) | `V` / `Q` | `P` / `/` |
| Taunt | `T` | `\` |

*In 1P Arcade and Training Mode, Player 1 can use either the P1 or P2 keyboard bindings.*

### Xbox Controller (Bluetooth or USB)

| Action | Button |
|---|---|
| Move / Aim | `D-Pad` / `Left Stick` |
| Jump | `A` |
| Physical Attack (hold + dir = Charge) | `B` |
| Special Attack (+ dir = N / S / U / D) | `Y` |
| Shield / Physical Parry | `X` |
| Spot / Roll / Air Dodge | `X` + `↓` / `←→` |
| Throw / Grab | `LB` or `RB` |
| EX Modifier (hold + Special) | `LT` / `RT` + `Y` |
| Ultimate / Super (100% meter) | `LB` + `RB` |
| Taunt | `View` / `Back` |
| Pause / Confirm Menus | `Menu` / `Start` |

### Touch Controls (Mobile / Android)

- On touch/coarse-pointer devices, an on-screen overlay appears automatically during fights (hidden on menus, VS splash, victory, pause, and CPU Demo).
- Left thumb pad supports multi-touch diagonals (`A`/`D`/`W`/`S`); right cluster maps to `JMP`, `ATK`, `SPC`, `SHD`, `THW`, `EX`, `SUP`, and `TNT`.
- Use the **`PAD`** button in the top-right/bottom utility strip to manually show or hide touch controls on any device.

### Utility Keys

- `Esc` — Pause / Controls & Move List
- `M` — Mute / Unmute Audio
- `Tab` — Toggle Hitboxes (Training Mode)

## Combat Mechanics

- **60 Hz fixed-timestep engine** with startup / active / recovery frame tables, hitstop, shake, sparks, and KO slow-mo.
- **Smash-style defense & grounded movement** — Shield meter with regen delay, height-matched **tap-only physical parries**, spot dodge, roll dodge, air dodge, and dodge/move staling.
- **Metered offense** — Directional specials (`N`/`S`/`U`/`D`), EX specials (33% meter), and 100% Ultimate/Super attacks with Super Flash freeze frames.
- **Wake-up options** — Hold `Down` to delay wake-up, hold `Left`/`Right` to wake-up roll, or press `Attack` for a get-up kick.
- **Defensive escapes & interactions** — Throw teching (press Throw on grab contact), pushblock, once-per-round Burst, head-on attack clashes, low ground-kick OTG follow-ups, corner bounces, low-HP comeback meter boost, and meter-awarding taunts.
- **Training & audio** — Live hitbox/frame-data panel, procedural Web Audio fallback + sampled SFX and per-stage music.

## Offline Android APK (GitHub Actions)

The repo includes [`.github/workflows/build-android-apk.yml`](.github/workflows/build-android-apk.yml) to package the game as a landscape fullscreen offline Android APK with Capacitor:

- Triggers automatically on pushes to `main` touching `index.html`, `styles.css`, `js/**`, `assets/**`, `capacitor.config.json`, `package.json`, `scripts/copy-web.mjs`, or the workflow file itself (and supports manual `workflow_dispatch`).
- Stages only the runtime files into `www/` via `node scripts/copy-web.mjs`, generates the Android project with `npx cap add android`, configures `sensorLandscape` + immersive fullscreen + screen-on, and runs `./gradlew assembleDebug`.
- Local staging commands:
  ```bash
  npm install
  npm run build:web   # copies index.html, styles.css, js/, assets/ into www/
  npm run cap:sync    # stages www/ and syncs Capacitor Android
  ```

## Adding More Family Fighters

1. Add the fighter's horizontal sprite strips (`.webp`, cell dimensions matching `manifest.json`), `portrait.png`, and `manifest.json` under `assets/fighters/<id>/`.
2. Register the fighter in `FIGHTERS` in `js/data.js` (stats, `maxHp`, archetype, quotes, `manifestSrc`, `portraitSrc`, move list, and special/super frame data).
3. Wire any custom special/super/AI behavior in `js/engine.js` and `js/ai.js` if the fighter uses a new `specialKind` or `superKind`.
4. The fighter automatically appears in Character Select, Arcade Mode, CPU Demo, and Training Mode.
