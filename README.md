# Fighting With My Family — Arcade Edition

A classic Street Fighter–inspired 2D fighting game featuring **Mat** (*The Saber Collector*) and **Britt** (*The Anchor Ace*), built with HTML5 Canvas, a deterministic **60 Hz fixed-timestep combat engine**, procedural Web Audio sound effects, and custom pixel-art family stages.

## Play Locally

Serve the folder with any static HTTP server (required for ES modules & `fetch` of sprite manifests):

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser. (You can also enable **GitHub Pages** on `main` to share a playable link with the whole family!)

## Game Modes

- **Arcade Mode** — Best-of-3 ladder across all 3 stages (*Living Room Dojo*, *Checkered Kitchen*, and *Back Garden BBQ*) with adjustable CPU difficulty (`Easy`, `Normal`, `Hard`).
- **2P Versus** — Local head-to-head on a shared laptop keyboard (with automatic mirror-match color tint if both players pick the same fighter).
- **Training Mode** — Live hitbox / hurtbox / pushbox visualizer (`Tab`), frame data readout (Startup / Active / Recovery / Advantage), damage & max combo counter, Auto Heal, Max Super, and Dummy AI behavior (`Stand`, `Crouch`, `Block All`, `Jump`, `CPU Fight`).
- **CPU Demo / Attract Mode** — Automatically launches from an idle title screen or directly from the main menu.

## Controls (Simplified 4-Button Arcade + Classic Motions)

| Action | Player 1 (or Solo) | Player 2 (2P Versus) |
|---|---|---|
| Move / Jump / Crouch | `W` `A` `S` `D` | `↑` `←` `↓` `→` |
| Light / Heavy Punch | `F` / `G` | `J` / `K` |
| Light / Heavy Kick | `R` / `T` | `U` / `I` |
| Special 1 (Saber Slash / Anchor Toss) | `H` (or `↓↙← + Atk`) | `L` (or `↓↙← + Atk`) |
| Special 2 (Pokéball Toss / Star Blast) | `Y` (or `↓↘→ + Atk`) | `O` (or `↓↘→ + Atk`) |
| **SUPER** (100% meter) | `V` or `Q` | `P` |
| Close Throw / Grab | `E` | `N` |
| Dash / Backdash | Double-tap `A` / `D` | Double-tap `←` / `→` |
| Block High / Low | Hold Back / `↓ + Back` | Hold Back / `↓ + Back` |

*In 1P Arcade and Training Mode, Player 1 can also use the Arrow Keys + `J/K/U/I/L/O`.*

- `Esc` — Pause / Controls & Move List
- `M` — Mute / Unmute Audio
- `Tab` — Toggle Hitboxes (Training Mode)

## Street Fighter Mechanics Included

- Deterministic **60 Hz** frame loop with **startup / active / recovery** frame tables
- **Hitstop** (impact freeze frames), screen shake, directional sparks, and **KO slow-mo zoom**
- **12-frame input buffer** with **target combos & special/super cancel windows** (`LP → HP → Special → Super`)
- **High / Low / Overhead blocking**, chip damage, **Guard Meter & Guard Break**, and unblockable close throws
- **Super Meter** with cinematic **Super Flash** freeze frame for **Hyper Saber** and **Super Star Surge**
- **Projectile clashes** (Pokéball vs Star Blast / returning Anchor boomerang!)

## Adding More Family Fighters

1. Drop the new fighter's horizontal sprite strips (`280×240` cells, feet aligned to baseline `y=224`, torso centered at `x=126`), `portrait.png`, and `manifest.json` into `assets/fighters/<id>/`.
2. Add the fighter's stats, quotes, move list, and special move frame data to `FIGHTERS` in `js/data.js`.
3. They will automatically appear on the Character Select screen!
