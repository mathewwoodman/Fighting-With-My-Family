# Flow Studio v2

AI-agent-first JSON CLI for generating fighters, ultimates, ultra-wide parallax stages, and shared VFX for **Fighting With My Family**. Pure Python standard library + Pillow (`GEMINI_API_KEY` required only for live API calls; `--dry-run` / `--estimate` / `ingest` / `dashboard` / `apply-review` / `scaffold` / `status` / `postprocess` run offline with zero API calls).

## Smart Two-Tier Routing & Budget Caps

Every image call is routed by tier so likeness quality stays high without overspending:

| Tier | Default Model (Env Override) | Used For |
|------|------------------------------|----------|
| `likeness` | `gemini-3-pro-image-preview` (`FLOW_LIKENESS_MODEL`) | `_ref_sprite.png`, `portrait.png`, 6 VN expression busts, heavy-hit `cutIn.webp`, hero stage sky/keyframe |
| `volume` | `gemini-2.5-flash-image` (`FLOW_VOLUME_MODEL`) | Move strips (referencing `_ref_sprite.png`), per-fighter FX, shared VFX pack, ambient loops, reaction props, 3-state destructibles, single-frame repairs |
| `qa` / planner | `gemini-2.5-flash` (`FLOW_QA_MODEL`) | Vision QA review (with `badFrames` targeting) & ultimate move planning |

When a `volume` move sheet still fails QA after cell repairs, it **escalates automatically to `likeness` on the final retry attempt**. Hard budget guards stop cleanly before overspending and save `job_state.json` so runs resume safely with `--resume`.

### Global Flags (usable before or after any subcommand)

- `--likeness-model MODEL`, `--volume-model MODEL`, `--qa-model MODEL`
- `--style TEXT`
- `--max-calls N` (hard cap on paid image calls)
- `--max-likeness-calls N` (hard cap on paid likeness-tier calls)
- `--estimate` (plan items, routing, and approximate cost with zero API calls)
- `--json` (strictly valid JSON to stdout matching `schemas.format_job_result` v2.0; progress logs go to stderr)

## Subcommands

```bash
# 1. Fighter (estimate/dry-run first, then live with hard budget cap & auto dashboard)
python3 -m scripts.flow_studio.studio fighter --id bob --name "Bob" --age adult --core-only --include-portraits --include-vn --include-cutin --include-fx --estimate --json
python3 -m scripts.flow_studio.studio fighter --id bob --name "Bob" --photo photo.jpg --age adult --include-portraits --include-vn --include-cutin --max-calls 20 --max-likeness-calls 10 --json
python3 -m scripts.flow_studio.studio fighter --id bob --name "Bob" --photo photo.jpg --age adult --resume --json

# 2. Ultimate move (sequential 12-cell MAIN + standalone SUPP VFX sheets)
python3 -m scripts.flow_studio.studio ultimate --id bob --name "Mega Slam" --desc "Rising leap into shockwave elbow" --ref-sprite assets/fighters/bob/_ref_sprite.png --sheets 5 --estimate --json
python3 -m scripts.flow_studio.studio ultimate --id bob --name "Mega Slam" --desc "Rising leap into shockwave elbow" --ref-sprite assets/fighters/bob/_ref_sprite.png --resume --max-calls 12 --json

# 3. Ultra-wide stage (5 layers, seam score, thumb.jpg, ambient, reaction & 3-state destructible props)
python3 -m scripts.flow_studio.studio stage --id park --preset sheringham --prompt "Sunny British park pavilion" --include-ambient --include-reactions --destructibles crate,barrel --estimate --json
python3 -m scripts.flow_studio.studio stage --id park --preset custom --world-width 3840 --floor-y 650 --prompt "Harbour boardwalk at sunset" --destructibles buoy,crate --max-calls 15 --json

# 4. Shared global VFX pack under assets/sfx/vfx/ (all volume tier)
python3 -m scripts.flow_studio.studio vfx-pack --estimate --json
python3 -m scripts.flow_studio.studio vfx-pack --items clashBurst,parryFlash,burstRing --max-calls 6 --json

# 5. Hybrid Flow / Google Drive ingest (zero API calls by default)
python3 -m scripts.flow_studio.studio ingest --input ~/Downloads/bob_flow_sheets --id bob --age adult --dry-run --json
python3 -m scripts.flow_studio.studio ingest --input ~/Downloads/bob_flow_sheets --id bob --age adult --json

# 6. Apply phone dashboard review_overrides.json (flips, offsets, queues rejected items in job_state.json)
python3 -m scripts.flow_studio.studio apply-review --dir assets/fighters/bob --overrides review_overrides.json --json

# 7. Emit copy/paste js/data.js snippet (never edits js/data.js directly)
python3 -m scripts.flow_studio.studio scaffold --kind fighter --input assets/fighters/mat/manifest.json
python3 -m scripts.flow_studio.studio scaffold --kind stage --input assets/stages/park/stage_layers.json --json

# 8. Regenerate self-contained offline Android phone review dashboard
python3 -m scripts.flow_studio.studio dashboard --dir assets/fighters/mat --title "Mat Sprite Review" --json

# 9. Inspect resumable job status & call spend
python3 -m scripts.flow_studio.studio status --dir assets/fighters/bob --json

# 10. Post-process a single sheet (chroma-key, 2px magenta edge cleanup, slice, align, WebP + contactFrame/hitbox hint)
python3 -m scripts.flow_studio.studio postprocess --input raw_sheet.png --cols 4 --rows 3 --out out.webp --json
```

## Android Phone Review & Hybrid Flow/Drive Workflow

1. **Generate or export sheets**: Run `studio fighter` / `stage` / `vfx-pack` via API, **or** export raw sheets from Google Flow into a Google Drive folder and run `studio ingest --input <folder> --id <fighter>`.
2. **Review offline on your phone**: Every job produces a single self-contained `review_dashboard.html` with inline base64 previews, animated FPS/frame-step strip player, checkerboard alpha toggle, magenta-halo badge, live `anchorX`/`baselineY` crosshair nudges, horizontal flip toggle, and Approve/Reject buttons. Open it directly on Android (no server required).
3. **Apply overrides & resume**: Tap **Export `review_overrides.json`**, run `studio apply-review --dir <folder> --overrides review_overrides.json`, then re-run with `--resume` to regenerate only the rejected items.
4. **Wire into `js/data.js`**: Run `studio scaffold --kind fighter|stage --input <dir>` and copy the snippet into `js/data.js` when ready.
