#!/usr/bin/env python3
"""Flow Studio v2 — AI-agent-first JSON CLI for sprites, ultimates, stages & VFX.

Subcommands:
  fighter       Two-tier fighter pack (ref sprite, portrait, VN busts, cut-in, moves, FX, QA/repair, scaffold, dashboard)
  ultimate      Plan & generate sequential 12-cell MAIN sheets + standalone SUPP VFX sheets
  stage         Ultra-wide parallax stage (seam check, thumb.jpg, ambient, reactions, 3-state destructibles, scaffold)
  vfx-pack      Generate global SHARED_VFX_PACK under assets/sfx/vfx/ (volume tier)
  ingest        Hybrid Google Flow / Drive raw sheet folder -> WebP + manifest.json + phone dashboard
  apply-review  Apply review_overrides.json exported from phone dashboard (flips, offsets, retry queue)
  scaffold      Emit copy/paste js/data.js snippet for fighter or stage (never edits js/data.js)
  dashboard     Regenerate self-contained offline phone HTML review dashboard for any folder
  status        Read job_state.json and report pending/done/failed/needs_review + calls spent
  postprocess   Chroma-key, halo cleanup, slice, align, pack WebP strip + contactFrame/hitbox hint
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from PIL import Image

from .budget import BudgetExceededError, BudgetGuard, estimate_plan
from .catalog import (
    CHROMA_HEX,
    CUTIN_SPEC,
    DEFAULT_ART_STYLE,
    DESTRUCTIBLE_STATES,
    FIGHTER_AGE_OPTIONS,
    FIGHTER_MOVES,
    FX_PROP_TEMPLATE,
    PARALLAX_ROLES,
    PORTRAIT_SPEC,
    SHARED_VFX_PACK,
    SMASH_V2_PACK_KEYS,
    VN_EXPRESSIONS,
    WIDE_STAGE_PRESETS,
    build_ambient_crowd_prompt,
    build_cutin_prompt,
    build_depth_layer_prompt,
    build_destructible_prop_prompt,
    build_fx_prop_prompt,
    build_move_sheet_prompt,
    build_portrait_prompt,
    build_reaction_prop_prompt,
    build_reference_sprite_prompt,
    build_stage_target_concept_prompt,
    build_ultimate_filename,
    build_ultimate_planner_prompt,
    build_vfx_prompt,
    build_vn_portrait_prompt,
    build_wide_stage_prompt,
    get_cell_spec_for_move,
    get_grid_for_frame_count,
    is_airborne_move,
    is_low_pose_move,
    resolve_persona,
    resolve_ultimate_spec,
    sanitize_filename,
)
from .dashboard import build_review_dashboard
from .drive_ingest import apply_review_overrides, ingest_raw_sheets
from .gemini_client import (
    DEFAULT_LIKENESS_MODEL,
    DEFAULT_QA_MODEL,
    DEFAULT_VOLUME_MODEL,
    GeminiClient,
    StudioAPIError,
    select_image_model,
)
from .image_ops import (
    align_and_pack_strip,
    check_body_scale_drift,
    chroma_key_image,
    clean_magenta_halo,
    compute_locked_scale_from_frames,
    compute_seam_score,
    estimate_contact_and_hitbox,
    make_portrait,
    make_stage_thumb,
    pack_destructible_states,
    save_webp,
    slice_grid,
    update_manifest,
)
from .job_state import DEFAULT_STATE_FILENAME, JobState
from .qa_repair import compare_stage_to_target, plan_stage_crowds, run_qa_with_repair
from .scaffolder import build_fighter_data_snippet, build_stage_data_snippet
from .schemas import format_job_result, validate_review_overrides

REPO_ROOT = Path(__file__).resolve().parents[2]
_MISSING = object()


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _log(msg: str, args: argparse.Namespace) -> None:
    """Write human progress logs to stderr in --json mode so stdout stays pure JSON."""
    stream = sys.stderr if getattr(args, "json", False) else sys.stdout
    print(msg, file=stream, flush=True)


def _emit_result(result: Dict[str, Any], args: argparse.Namespace, human_lines: Sequence[str] = ()) -> None:
    if getattr(args, "json", False):
        print(json.dumps(result, indent=2, allow_nan=False))
        return
    for line in human_lines:
        print(line)


def _parse_csv(raw: str) -> List[str]:
    return [part.strip() for part in str(raw or "").split(",") if part.strip()]


def _parse_flip_map(raw: str) -> Dict[str, bool]:
    text = str(raw or "").strip()
    if not text:
        return {}
    if text.startswith("{"):
        data = json.loads(text)
        if not isinstance(data, dict):
            raise ValueError("--flip-map JSON must be an object mapping anim keys to booleans.")
        return {str(k): bool(v) for k, v in data.items()}
    return {k: True for k in _parse_csv(text)}


def _repo_rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(REPO_ROOT.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def _slugify(value: str) -> str:
    cleaned = sanitize_filename(value, fallback="prop").lower().replace("-", "_")
    return cleaned or "prop"


def _routing_preview(args: argparse.Namespace, max_retries: int) -> Dict[str, Any]:
    return {
        "likeness_model": args.likeness_model,
        "volume_model": args.volume_model,
        "qa_model": args.qa_model,
        "escalation": (
            f"volume -> {args.likeness_model} on final retry attempt {max_retries}"
            if max_retries >= 1
            else "disabled (max_retries=0)"
        ),
        "sample_selected_models": {
            "likeness_asset": select_image_model(
                "likeness",
                attempt=0,
                max_retries=max_retries,
                likeness_model=args.likeness_model,
                volume_model=args.volume_model,
            ),
            "volume_attempt_0": select_image_model(
                "volume",
                attempt=0,
                max_retries=max_retries,
                likeness_model=args.likeness_model,
                volume_model=args.volume_model,
            ),
            "volume_final_retry": select_image_model(
                "volume",
                attempt=max_retries,
                max_retries=max_retries,
                likeness_model=args.likeness_model,
                volume_model=args.volume_model,
            ),
        },
    }


def _make_budget_and_client(
    args: argparse.Namespace,
    *,
    state: Optional[JobState] = None,
    require_client: bool = True,
) -> Tuple[BudgetGuard, Optional[GeminiClient]]:
    dry = bool(getattr(args, "dry_run", False) or getattr(args, "estimate", False))
    prior_budget = (state.data.get("budget") if state is not None else None) or {}
    if getattr(args, "resume", False) and isinstance(prior_budget, dict) and prior_budget:
        budget = BudgetGuard.from_summary_dict(
            prior_budget,
            max_calls=args.max_calls,
            max_likeness_calls=args.max_likeness_calls,
            dry_run=dry,
        )
    else:
        budget = BudgetGuard(
            max_calls=args.max_calls,
            max_likeness_calls=args.max_likeness_calls,
            dry_run=dry,
        )
    if not require_client:
        return budget, None
    client = GeminiClient(
        likeness_model=args.likeness_model,
        volume_model=args.volume_model,
        qa_model=args.qa_model,
        budget=budget,
    )
    return budget, client


def _maybe_build_dashboard(
    out_dir: Path,
    title: str,
    args: argparse.Namespace,
    warnings: List[str],
    *,
    job_state_path: Optional[Path] = None,
) -> Optional[str]:
    if not out_dir.exists():
        return None
    try:
        dash_path = build_review_dashboard(
            out_dir,
            title=title,
            job_state_path=job_state_path,
        )
        return _repo_rel(dash_path)
    except Exception as exc:
        warnings.append(f"dashboard generation skipped: {exc}")
        _log(f"Warning: dashboard generation failed: {exc}", args)
        return None


def _select_fighter_moves(args: argparse.Namespace) -> List[Dict[str, object]]:
    by_key = {str(m["key"]): m for m in FIGHTER_MOVES}
    selected: List[Dict[str, object]] = list(FIGHTER_MOVES)
    if getattr(args, "smash_v2_pack", False):
        selected = [by_key[k] for k in SMASH_V2_PACK_KEYS if k in by_key]
    elif getattr(args, "smash_v2", False):
        selected = [m for m in selected if m.get("smashV2")]
    elif args.core_only:
        selected = [m for m in selected if m.get("core")]
    if args.moves:
        want = set(_parse_csv(args.moves))
        unknown = sorted(want - set(by_key.keys()))
        if unknown:
            raise ValueError(f"Unknown move key(s): {', '.join(unknown)}")
        selected = [m for m in FIGHTER_MOVES if str(m["key"]) in want]
    # Always process `idle` first when present so its standing height locks scale for every other move.
    selected.sort(key=lambda m: 0 if str(m.get("key")) == "idle" else 1)
    return selected


def _resolve_fx_props(args: argparse.Namespace) -> List[str]:
    if getattr(args, "fx_props", ""):
        props = [_slugify(p) for p in _parse_csv(args.fx_props)]
        return [p if p.startswith("fx_") else f"fx_{p}" for p in props]
    if getattr(args, "include_fx", False):
        return ["fx_signature_burst", "fx_signature_prop"]
    return []


def _resolve_stage_props(args: argparse.Namespace) -> Tuple[List[str], List[str]]:
    reaction_raw = _parse_csv(getattr(args, "reaction_props", ""))
    if reaction_raw:
        reaction_props = [_slugify(p) for p in reaction_raw]
    elif getattr(args, "include_reactions", False):
        reaction_props = ["lantern", "signpost"]
    else:
        reaction_props = []
    destructibles = [_slugify(p) for p in _parse_csv(getattr(args, "destructibles", ""))]
    return reaction_props, destructibles


# ---------------------------------------------------------------------------
# Subcommand: fighter
# ---------------------------------------------------------------------------
def cmd_fighter(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    out_dir = Path(args.out) if args.out else REPO_ROOT / "assets" / "fighters" / args.id
    target_h = args.target_height or int(FIGHTER_AGE_OPTIONS[args.age]["targetHeight"])
    selected_moves = _select_fighter_moves(args)
    fx_props = _resolve_fx_props(args)
    ref_path = Path(args.ref_sprite) if args.ref_sprite else out_dir / "_ref_sprite.png"
    is_plan_only = bool(args.dry_run or args.estimate)

    # Build deterministic job items list with explicit two-tier routing.
    plan_items: List[Dict[str, Any]] = []
    if not ref_path.exists():
        plan_items.append({"id": "_ref_sprite", "kind": "ref_sprite", "tier": "likeness", "metadata": {"output": "_ref_sprite.png"}})
    if args.include_portraits:
        plan_items.append({"id": "portrait", "kind": "portrait", "tier": str(PORTRAIT_SPEC.get("tier", "likeness")), "metadata": {"output": str(PORTRAIT_SPEC["filename"])}})
    if args.include_vn:
        for expr in VN_EXPRESSIONS:
            plan_items.append({
                "id": f"vn:{expr['key']}",
                "kind": "vn_portrait",
                "tier": str(expr.get("tier", "likeness")),
                "metadata": {"expression": expr["key"], "output": str(expr["filename"])},
            })
    if args.include_cutin:
        plan_items.append({"id": "cutIn", "kind": "cutin", "tier": str(CUTIN_SPEC.get("tier", "likeness")), "metadata": {"output": str(CUTIN_SPEC["filename"])}})
    for move in selected_moves:
        plan_items.append({
            "id": str(move["key"]),
            "kind": "move",
            "tier": str(move.get("tier", "volume")),
            "metadata": {"frames": int(move["frames"]), "fps": int(move["fps"]), "loop": bool(move["loop"])},
        })
    for fx_key in fx_props:
        plan_items.append({
            "id": fx_key,
            "kind": "fx_prop",
            "tier": str(FX_PROP_TEMPLATE.get("tier", "volume")),
            "metadata": {"output": f"{fx_key}.webp"},
        })

    include_ultimate = bool(getattr(args, "include_ultimate", False) or getattr(args, "smash_v2_pack", False))
    ult_spec = resolve_ultimate_spec(
        args.id,
        args.name,
        name=getattr(args, "ultimate_name", ""),
        desc=getattr(args, "ultimate_desc", ""),
        sheets=int(getattr(args, "ultimate_sheets", 0) or 0),
    ) if include_ultimate else None

    if include_ultimate and ult_spec is not None:
        ult_sheets = int(ult_spec["sheets"])
        for i in range(1, ult_sheets + 1):
            plan_items.append({"id": f"ultimate:main_{i:02d}", "kind": "ultimate_main", "tier": "volume", "metadata": {"frames": 12}})
        for i in range(1, 3):
            plan_items.append({"id": f"ultimate:supp_{i:02d}", "kind": "ultimate_supp", "tier": "volume", "metadata": {"frames": 12}})

    estimate = estimate_plan(
        plan_items,
        max_retries=args.max_retries,
        include_qa=not args.skip_qa,
        max_cell_repairs=args.max_cell_repairs,
    )
    if include_ultimate and ult_spec is not None:
        estimate["base_calls"]["qa"] += 1
        estimate["base_calls"]["total"] += 1
        estimate["worst_case_calls"]["qa"] += 1
        estimate["worst_case_calls"]["total"] += 1
        estimate["estimated_cost_usd"]["base"] = round(float(estimate["estimated_cost_usd"]["base"]) + float(estimate["unit_costs_usd"]["qa"]), 4)
        estimate["estimated_cost_usd"]["worst_case"] = round(float(estimate["estimated_cost_usd"]["worst_case"]) + float(estimate["unit_costs_usd"]["qa"]), 4)
    routing = _routing_preview(args, args.max_retries)

    persona = resolve_persona(
        args.id,
        archetype=getattr(args, "archetype", ""),
        fighting_style=getattr(args, "fighting_style", ""),
        posture=getattr(args, "posture", ""),
        signature_props=getattr(args, "props", ""),
        strengths=getattr(args, "strengths", ""),
        weaknesses=getattr(args, "weaknesses", ""),
    )

    if is_plan_only:
        sample_prompts: Dict[str, str] = {
            "reference_sprite": build_reference_sprite_prompt(args.name, args.age, args.style, args.notes),
        }
        if selected_moves:
            sample_prompts["first_move"] = build_move_sheet_prompt(args.name, selected_moves[0], args.age, args.style, persona=persona)
        if args.include_portraits:
            sample_prompts["portrait"] = build_portrait_prompt(args.name, args.age, args.style, args.notes)
        if args.include_vn and VN_EXPRESSIONS:
            sample_prompts["vn_first"] = build_vn_portrait_prompt(args.name, str(VN_EXPRESSIONS[0]["key"]), args.age, args.style, args.notes)
        if args.include_cutin:
            sample_prompts["cutIn"] = build_cutin_prompt(args.name, "SUPER", args.age, args.style, args.accent_color, args.notes)
        if fx_props:
            sample_prompts["fx_first"] = build_fx_prop_prompt(args.name, fx_props[0], f"{args.name} signature effect", style=args.style)
        if include_ultimate and ult_spec is not None:
            sample_prompts["ultimate_planner"] = build_ultimate_planner_prompt(
                str(ult_spec["name"]),
                str(ult_spec["desc"]),
                int(ult_spec["sheets"]),
                persona.get("fightingStyle", "") if persona else "",
            )

        outputs = {
            "persona": persona,
            "ultimate": ult_spec,
            "out_dir": _repo_rel(out_dir),
            "target_height": target_h,
            "ref_sprite_exists": ref_path.exists(),
            "planned_items": plan_items,
            "move_keys": [str(m["key"]) for m in selected_moves],
            "fx_keys": fx_props,
            "routing": routing,
            "estimate": estimate,
            "sample_prompts": sample_prompts,
            "note": (
                f"Includes full un-streamlined multi-sheet Ultimate '{ult_spec['name']}' "
                f"({ult_spec['sheets']} sequential 12-cell MAIN sheets + est 2 standalone 12-cell SUPP VFX sheets)."
                if include_ultimate and ult_spec is not None
                else "Pass --include-ultimate (or --smash-v2-pack) to include the full multi-sheet Ultimate inside this pack."
            ),
        }
        result = format_job_result(
            kind="fighter",
            status="dry_run",
            target_id=args.id,
            outputs=outputs,
            budget=estimate,
            metadata={"name": args.name, "age": args.age, "estimate_only": bool(args.estimate), "skip_qa": bool(args.skip_qa)},
            started_at=started_at,
            finished_at=_utc_now(),
            duration_sec=time.monotonic() - t0,
        )
        human = [
            f"[DRY RUN] Fighter '{args.name}' ({args.id}, age={args.age}, targetHeight={target_h}) -> {out_dir}",
            f"[DRY RUN] Items ({len(plan_items)}): likeness={estimate['counts_by_tier'].get('likeness', 0)}, volume={estimate['counts_by_tier'].get('volume', 0)}, moves={len(selected_moves)}, fx={len(fx_props)}",
            f"[DRY RUN] Models: likeness={args.likeness_model}, volume={args.volume_model}, qa={args.qa_model} ({routing['escalation']})",
            f"[ESTIMATE] Base calls={estimate['base_calls']['total']} (est ${estimate['estimated_cost_usd']['base']:.3f}) | Worst-case={estimate['worst_case_calls']['total']} (est ${estimate['estimated_cost_usd']['worst_case']:.3f})",
        ]
        if args.dry_run and not args.json:
            human.append("\n--- SAMPLE REFERENCE PROMPT ---\n" + sample_prompts["reference_sprite"])
            if "first_move" in sample_prompts:
                human.append("\n--- SAMPLE FIRST MOVE PROMPT ---\n" + sample_prompts["first_move"])
        _emit_result(result, args, human)
        return 0

    if not ref_path.exists() and not args.photo:
        raise ValueError("Provide --photo to generate _ref_sprite.png, or pass an existing --ref-sprite path.")

    out_dir.mkdir(parents=True, exist_ok=True)
    state = JobState.load_or_create(
        out_dir,
        job_id=f"fighter-{args.id}",
        job_type="fighter",
        items=plan_items,
        metadata={"name": args.name, "age": args.age, "targetHeight": target_h, "routing": routing},
    )
    budget, client = _make_budget_and_client(args, state=state, require_client=True)
    assert client is not None

    warnings: List[str] = []
    errors: List[str] = []
    qa_scores: List[int] = []
    needs_review_items: List[str] = []
    generated_outputs: Dict[str, Any] = {
        "out_dir": _repo_rel(out_dir),
        "ref_sprite": _repo_rel(ref_path),
        "moves": {},
        "vn_portraits": {},
        "fx_sheets": {},
    }
    status = "ok"

    def _should_skip(item_id: str, expected_path: Optional[Path] = None) -> bool:
        if not args.resume:
            return False
        existing = state.get_item(item_id)
        if not existing or existing.get("status") != "done":
            return False
        if expected_path is not None and not expected_path.exists():
            return False
        return True

    try:
        # 1. Locked reference sprite (likeness tier)
        if not ref_path.exists():
            _log(f"[_ref_sprite] Generating likeness reference sprite for {args.name}...", args)
            ref_img = client.generate_image(
                build_reference_sprite_prompt(args.name, args.age, args.style, args.notes),
                reference_images=[args.photo],
                aspect_ratio="3:4",
                tier="likeness",
                attempt=0,
                max_retries=0,
            )
            ref_img = clean_magenta_halo(chroma_key_image(ref_img, CHROMA_HEX))
            ref_path.parent.mkdir(parents=True, exist_ok=True)
            ref_img.save(ref_path)
            state.mark_done(
                "_ref_sprite",
                output_path=_repo_rel(ref_path),
                model_used=client.last_model_used,
                tier="likeness",
                attempts=1,
            )
            state.update_budget(budget.summary_dict())
            _log(f"  Saved {_repo_rel(ref_path)} (model={client.last_model_used})", args)
        else:
            state.ensure_item("_ref_sprite", kind="ref_sprite", tier="likeness")
            state.mark_done("_ref_sprite", output_path=_repo_rel(ref_path), model_used="existing", tier="likeness")

        # 2. Optional portrait (likeness tier)
        if args.include_portraits:
            portrait_path = out_dir / str(PORTRAIT_SPEC["filename"])
            if _should_skip("portrait", portrait_path):
                _log("[portrait] Resume: already done, skipping.", args)
                generated_outputs["portrait"] = _repo_rel(portrait_path)
            else:
                _log("[portrait] Generating likeness portrait...", args)
                p_img = client.generate_image(
                    build_portrait_prompt(args.name, args.age, args.style, args.notes),
                    reference_images=[ref_path],
                    aspect_ratio=str(PORTRAIT_SPEC.get("aspectRatio", "1:1")),
                    tier="likeness",
                    attempt=0,
                    max_retries=0,
                )
                p_img = clean_magenta_halo(chroma_key_image(p_img, CHROMA_HEX))
                size = int(PORTRAIT_SPEC.get("size", [256, 256])[0])
                p_out = make_portrait(p_img, size=size)
                p_out.save(portrait_path)
                rel_p = f"assets/fighters/{args.id}/{PORTRAIT_SPEC['filename']}"
                generated_outputs["portrait"] = rel_p
                update_manifest(
                    out_dir, args.id, target_h, "idle", f"assets/fighters/{args.id}/idle.webp",
                    12, 8, True, 1.0, portrait=rel_p,
                ) if (out_dir / "manifest.json").exists() else None
                state.mark_done("portrait", output_path=_repo_rel(portrait_path), model_used=client.last_model_used, tier="likeness", attempts=1)
                state.update_budget(budget.summary_dict())

        # 3. Optional 6 VN expression busts (likeness tier)
        vn_rel_map: Dict[str, str] = {}
        if args.include_vn:
            for expr in VN_EXPRESSIONS:
                expr_key = str(expr["key"])
                item_id = f"vn:{expr_key}"
                vn_path = out_dir / str(expr["filename"])
                if _should_skip(item_id, vn_path):
                    _log(f"[{item_id}] Resume: already done, skipping.", args)
                    vn_rel_map[expr_key] = f"assets/fighters/{args.id}/{expr['filename']}"
                    continue
                _log(f"[{item_id}] Generating VN bust ({expr_key})...", args)
                vn_img = client.generate_image(
                    build_vn_portrait_prompt(args.name, expr_key, args.age, args.style, args.notes),
                    reference_images=[ref_path],
                    aspect_ratio=str(expr.get("aspectRatio", "1:1")),
                    tier="likeness",
                    attempt=0,
                    max_retries=0,
                )
                vn_img = clean_magenta_halo(chroma_key_image(vn_img, CHROMA_HEX))
                target_sz = tuple(int(v) for v in expr.get("size", [512, 512]))
                vn_img = make_portrait(vn_img, size=target_sz[0])
                save_webp(vn_img, vn_path)
                vn_rel_map[expr_key] = f"assets/fighters/{args.id}/{expr['filename']}"
                state.mark_done(item_id, output_path=_repo_rel(vn_path), model_used=client.last_model_used, tier="likeness", attempts=1)
                state.update_budget(budget.summary_dict())
            generated_outputs["vn_portraits"] = vn_rel_map

        # 4. Optional heavy-hit / super cut-in banner (likeness tier)
        cutin_rel: Optional[str] = None
        if args.include_cutin:
            cutin_path = out_dir / str(CUTIN_SPEC["filename"])
            if _should_skip("cutIn", cutin_path):
                _log("[cutIn] Resume: already done, skipping.", args)
                cutin_rel = f"assets/fighters/{args.id}/{CUTIN_SPEC['filename']}"
            else:
                _log("[cutIn] Generating heavy-hit cut-in banner...", args)
                c_img = client.generate_image(
                    build_cutin_prompt(args.name, "SUPER", args.age, args.style, args.accent_color, args.notes),
                    reference_images=[ref_path],
                    aspect_ratio=str(CUTIN_SPEC.get("aspectRatio", "21:9")),
                    tier="likeness",
                    attempt=0,
                    max_retries=0,
                )
                c_img = clean_magenta_halo(chroma_key_image(c_img, CHROMA_HEX))
                cw, ch = (int(v) for v in CUTIN_SPEC.get("size", [1024, 320]))
                c_img = c_img.resize((cw, ch), Image.Resampling.LANCZOS)
                save_webp(c_img, cutin_path)
                cutin_rel = f"assets/fighters/{args.id}/{CUTIN_SPEC['filename']}"
                state.mark_done("cutIn", output_path=_repo_rel(cutin_path), model_used=client.last_model_used, tier="likeness", attempts=1)
                state.update_budget(budget.summary_dict())
            generated_outputs["cut_in"] = cutin_rel

        # 5. Moves (volume tier referencing _ref_sprite, escalating to likeness on final QA retry)
        portrait_rel = f"assets/fighters/{args.id}/{PORTRAIT_SPEC['filename']}" if args.include_portraits else None
        locked_scale: Optional[float] = None
        idle_cell_h: Optional[int] = None
        expected_body_h: int = target_h
        existing_manifest_path = out_dir / "manifest.json"
        if existing_manifest_path.exists():
            try:
                _em = json.loads(existing_manifest_path.read_text(encoding="utf-8"))
                if _em.get("lockedScale"):
                    locked_scale = float(_em["lockedScale"])
                if _em.get("idleCellHeight"):
                    idle_cell_h = int(_em["idleCellHeight"])
                if _em.get("expectedBodyHeight"):
                    expected_body_h = int(_em["expectedBodyHeight"])
            except Exception:
                pass
        for move in selected_moves:
            key = str(move["key"])
            out_webp = out_dir / f"{key}.webp"
            if _should_skip(key, out_webp):
                _log(f"[{key}] Resume: already done, skipping.", args)
                generated_outputs["moves"][key] = {"path": _repo_rel(out_webp), "skipped_resume": True}
                continue

            frames_n = int(move["frames"])
            grid = get_grid_for_frame_count(frames_n)
            _log(f"[{key}] Generating {frames_n}f ({grid['cols']}x{grid['rows']}) via volume tier...", args)
            prompt = build_move_sheet_prompt(args.name, move, args.age, args.style, persona=persona)
            raw_sheet = client.generate_image(
                prompt,
                reference_images=[ref_path],
                aspect_ratio=str(grid["aspectRatio"]),
                tier=str(move.get("tier", "volume")),
                attempt=0,
                max_retries=args.max_retries,
            )
            model_used = client.last_model_used
            tier_used = client.last_tier_used

            if args.skip_qa:
                qa_res: Dict[str, Any] = {
                    "sheet": raw_sheet,
                    "score": 100,
                    "approved": True,
                    "needs_review": False,
                    "issues": [],
                    "sheet_attempts": 1,
                    "repairs_used": 0,
                    "escalated": False,
                }
            else:
                qa_res = run_qa_with_repair(
                    client,
                    move,
                    ref_path,
                    raw_sheet,
                    grid,
                    max_sheet_retries=args.max_retries,
                    persona=persona,
                    max_cell_repairs=args.max_cell_repairs,
                    target_height=target_h,
                    fighter_name=args.name,
                    age=args.age,
                    style=args.style,
                )
                model_used = client.last_model_used or model_used
                if qa_res.get("escalated"):
                    tier_used = "likeness"

            cleaned = clean_magenta_halo(chroma_key_image(qa_res["sheet"], CHROMA_HEX))
            sliced = slice_grid(cleaned, int(grid["cols"]), int(grid["rows"]), frames_n)
            # Lock standing scale once from `idle` so crouches never grow giant and overhead weapons never shrink the fighter.
            if key == "idle" or locked_scale is None:
                _ls, _iw, _ih = compute_locked_scale_from_frames(sliced, target_height=target_h)
                if key == "idle":
                    locked_scale, idle_cell_h, expected_body_h = _ls, _ih, target_h
            cell = get_cell_spec_for_move(key)
            airborne = is_airborne_move(key)
            strip, scale = align_and_pack_strip(
                sliced,
                cell_w=cell["cell_w"],
                cell_h=cell["cell_h"],
                anchor_x=cell["anchor_x"],
                baseline_y=cell["baseline_y"],
                target_height=target_h,
                fixed_scale=locked_scale,
                src_cell_height=idle_cell_h,
                preserve_vertical=airborne,
            )
            aligned_frames = slice_grid(strip, frames_n, 1, frames_n)
            scale_warn = (
                check_body_scale_drift(
                    aligned_frames,
                    expected_body_h,
                    is_low_pose=is_low_pose_move(key),
                )
                if key != "idle" and locked_scale is not None
                else None
            )
            if scale_warn:
                warnings.append(f"{key}: {scale_warn}")
                _log(f"  [SCALE WARNING] {key}: {scale_warn}", args)
            hint = estimate_contact_and_hitbox(
                aligned_frames,
                cell_w=cell["cell_w"],
                cell_h=cell["cell_h"],
                anchor_x=cell["anchor_x"],
                baseline_y=cell["baseline_y"],
                target_height=target_h,
            )
            save_webp(strip, out_webp)

            rel_src = f"assets/fighters/{args.id}/{key}.webp"
            score = int(qa_res.get("score", 0))
            qa_scores.append(score)
            update_manifest(
                out_dir,
                args.id,
                target_h,
                key,
                rel_src,
                frames_n,
                int(move["fps"]),
                bool(move["loop"]),
                scale,
                cell_w=cell["cell_w"],
                cell_h=cell["cell_h"],
                anchor_x=cell["anchor_x"],
                baseline_y=cell["baseline_y"],
                contact_frame=int(hint.get("contactFrame", 0)) or None,
                hitbox_hint=hint.get("hitbox"),
                tier=tier_used,
                qa_score=score,
                portrait=portrait_rel,
                vn_portraits=vn_rel_map or None,
                cut_in=cutin_rel,
                locked_scale=locked_scale if key == "idle" else None,
                idle_cell_height=idle_cell_h if key == "idle" else None,
                expected_body_height=expected_body_h if key == "idle" else None,
                scale_warning=scale_warn,
            )

            move_meta = {
                "scale": scale,
                "contactFrame": hint.get("contactFrame"),
                "hitbox": hint.get("hitbox"),
                "reachPx": hint.get("reachPx"),
                "escalated": bool(qa_res.get("escalated")),
            }
            if qa_res.get("needs_review"):
                needs_review_items.append(key)
                state.mark_needs_review(
                    key,
                    output_path=_repo_rel(out_webp),
                    model_used=model_used,
                    qa_score=score,
                    issues=list(qa_res.get("issues") or []),
                    attempts=int(qa_res.get("sheet_attempts", 1)),
                    repair_attempts=int(qa_res.get("repairs_used", 0)),
                    tier=tier_used,
                    metadata=move_meta,
                )
            else:
                state.mark_done(
                    key,
                    output_path=_repo_rel(out_webp),
                    model_used=model_used,
                    qa_score=score,
                    issues=list(qa_res.get("issues") or []),
                    attempts=int(qa_res.get("sheet_attempts", 1)),
                    repair_attempts=int(qa_res.get("repairs_used", 0)),
                    tier=tier_used,
                    metadata=move_meta,
                )
            state.update_budget(budget.summary_dict())
            generated_outputs["moves"][key] = {
                "path": _repo_rel(out_webp),
                "score": score,
                "needs_review": bool(qa_res.get("needs_review")),
                "contactFrame": hint.get("contactFrame"),
                "hitbox": hint.get("hitbox"),
                "reachPx": hint.get("reachPx"),
                "model_used": model_used,
                "escalated": bool(qa_res.get("escalated")),
            }
            _log(f"  Saved {out_webp.name} (score={score}, contactFrame={hint.get('contactFrame')}, scale={scale})", args)

        # 6. Optional standalone per-fighter FX sheets (volume tier)
        fx_manifest_map: Dict[str, Any] = {}
        for fx_key in fx_props:
            fx_path = out_dir / f"{fx_key}.webp"
            if _should_skip(fx_key, fx_path):
                _log(f"[{fx_key}] Resume: already done, skipping.", args)
                fx_manifest_map[fx_key] = {"src": f"assets/fighters/{args.id}/{fx_key}.webp"}
                continue
            _log(f"[{fx_key}] Generating standalone FX sheet (volume tier)...", args)
            fx_frames = int(FX_PROP_TEMPLATE.get("frames", 12))
            fx_grid = FX_PROP_TEMPLATE.get("grid", {"cols": 4, "rows": 3})
            fx_raw = client.generate_image(
                build_fx_prop_prompt(args.name, fx_key, f"dramatic {fx_key} effect for {args.name}", frames=fx_frames, style=args.style),
                reference_images=[],
                aspect_ratio=str(FX_PROP_TEMPLATE.get("aspectRatio", "16:9")),
                tier="volume",
                attempt=0,
                max_retries=args.max_retries,
            )
            fx_clean = clean_magenta_halo(chroma_key_image(fx_raw, CHROMA_HEX))
            fx_sliced = slice_grid(fx_clean, int(fx_grid["cols"]), int(fx_grid["rows"]), fx_frames)
            fx_strip, _ = align_and_pack_strip(
                fx_sliced,
                cell_w=int(FX_PROP_TEMPLATE.get("cellWidth", 336)),
                cell_h=int(FX_PROP_TEMPLATE.get("cellHeight", 252)),
                anchor_x=int(FX_PROP_TEMPLATE.get("anchorX", 168)),
                baseline_y=int(FX_PROP_TEMPLATE.get("baselineY", 242)),
                target_height=int(FX_PROP_TEMPLATE.get("cellHeight", 252)) - 20,
            )
            save_webp(fx_strip, fx_path)
            fx_manifest_map[fx_key] = {
                "src": f"assets/fighters/{args.id}/{fx_key}.webp",
                "frames": fx_frames,
                "fps": int(FX_PROP_TEMPLATE.get("fps", 16)),
                "loop": False,
            }
            state.mark_done(fx_key, output_path=_repo_rel(fx_path), model_used=client.last_model_used, tier="volume", attempts=1)
            state.update_budget(budget.summary_dict())
            generated_outputs["fx_sheets"][fx_key] = fx_manifest_map[fx_key]

        if fx_manifest_map and (out_dir / "manifest.json").exists():
            manifest_data = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
            first_key = next(iter(manifest_data.get("animations", {})), "idle")
            first_anim = manifest_data.get("animations", {}).get(first_key, {})
            update_manifest(
                out_dir,
                args.id,
                target_h,
                first_key,
                str(first_anim.get("src", f"assets/fighters/{args.id}/{first_key}.webp")),
                int(first_anim.get("frames", 12)),
                int(first_anim.get("fps", 8)),
                bool(first_anim.get("loop", True)),
                float(first_anim.get("scale", 1.0)),
                fx_sheets=fx_manifest_map,
            )

        # 7. Optional full un-streamlined multi-sheet Ultimate (planner -> sequential MAIN sheets -> standalone SUPP VFX)
        if include_ultimate and ult_spec is not None:
            ult_dir = out_dir / "_ultimate"
            ult_context = persona.get("fightingStyle", "") if persona else ""
            ult_out = _run_ultimate_sequence(
                fighter_id=args.id,
                ult_name=str(ult_spec["name"]),
                ult_desc=str(ult_spec["desc"]),
                sheets=int(ult_spec["sheets"]),
                context=ult_context,
                ref_sprite=ref_path,
                out_dir=ult_dir,
                age=args.age,
                style=args.style,
                max_retries=args.max_retries,
                resume=bool(args.resume),
                client=client,
                budget=budget,
                args=args,
                warnings=warnings,
                routing=routing,
            )
            generated_outputs["ultimate"] = ult_out

        if needs_review_items:
            status = "needs_review"

    except BudgetExceededError as exc:
        status = "budget_stopped"
        warnings.append(str(exc))
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())
        _log(f"Budget cap reached — progress saved cleanly to {out_dir / DEFAULT_STATE_FILENAME}: {exc}", args)
    except StudioAPIError as exc:
        status = "error"
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())
        _log(f"API error: {exc}", args)

    # Emit data_scaffold.js (never modifies js/data.js)
    manifest_file = out_dir / "manifest.json"
    if manifest_file.exists():
        try:
            manifest_obj = json.loads(manifest_file.read_text(encoding="utf-8"))
            manifest_obj.setdefault("id", args.id)
            manifest_obj.setdefault("name", args.name)
            snippet = build_fighter_data_snippet(manifest_obj)
            scaffold_path = out_dir / "data_scaffold.js"
            scaffold_path.write_text(snippet + "\n", encoding="utf-8")
            generated_outputs["data_scaffold"] = _repo_rel(scaffold_path)
        except Exception as exc:
            warnings.append(f"data_scaffold generation skipped: {exc}")

    # Build self-contained phone review dashboard
    dash_rel = _maybe_build_dashboard(
        out_dir,
        f"Fighter Review — {args.name}",
        args,
        warnings,
        job_state_path=out_dir / DEFAULT_STATE_FILENAME,
    )
    if dash_rel:
        generated_outputs["dashboard"] = dash_rel

    generated_outputs["job_state"] = _repo_rel(out_dir / DEFAULT_STATE_FILENAME)
    qa_summary = {
        "scored_items": len(qa_scores),
        "avg_score": round(sum(qa_scores) / len(qa_scores), 1) if qa_scores else None,
        "needs_review": needs_review_items,
    }
    result = format_job_result(
        kind="fighter",
        status=status,
        target_id=args.id,
        job_id=f"fighter-{args.id}",
        outputs=generated_outputs,
        qa_summary=qa_summary,
        budget=budget.summary_dict(),
        warnings=warnings,
        errors=errors,
        metadata={"name": args.name, "age": args.age, "routing": routing},
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [
        f"Fighter '{args.name}' finished with status={status} -> {out_dir}",
        f"State: {out_dir / DEFAULT_STATE_FILENAME} | Scaffold: {out_dir / 'data_scaffold.js'}",
        f"Calls: likeness={budget.likeness_calls}, volume={budget.volume_calls}, qa={budget.qa_calls} (est ${budget.estimated_cost_usd:.3f})",
    ])
    return 0 if status in ("ok", "needs_review", "partial") else 1


def _run_ultimate_sequence(
    *,
    fighter_id: str,
    ult_name: str,
    ult_desc: str,
    sheets: int,
    context: str,
    ref_sprite: Path,
    out_dir: Path,
    age: str,
    style: str,
    max_retries: int,
    resume: bool,
    client: GeminiClient,
    budget: BudgetGuard,
    args: argparse.Namespace,
    warnings: List[str],
    routing: Dict[str, Any],
) -> Dict[str, Any]:
    """Full un-streamlined Ultimate workflow: storyboard planner -> sequential 12-cell MAIN sheets -> standalone 12-cell SUPP VFX."""
    out_dir.mkdir(parents=True, exist_ok=True)
    plan_file = out_dir / "ultimate_plan.json"
    state = JobState.load_or_create(
        out_dir,
        job_id=f"ultimate-{fighter_id}-{_slugify(ult_name)}",
        job_type="ultimate",
        metadata={"ultimate_name": ult_name, "desc": ult_desc, "routing": routing},
    )
    outputs: Dict[str, Any] = {
        "name": ult_name,
        "desc": ult_desc,
        "sheets_requested": sheets,
        "out_dir": _repo_rel(out_dir),
        "main": [],
        "supplements": [],
    }

    if resume and plan_file.exists():
        plan = json.loads(plan_file.read_text(encoding="utf-8"))
        _log(f"[ultimate] Resume: loaded existing plan from {plan_file}", args)
    else:
        _log(f"[ultimate] Planning '{ult_name}' ({sheets} sequential 12-cell main sheets)...", args)
        plan = client.generate_json(build_ultimate_planner_prompt(ult_name, ult_desc, sheets, context))
        plan_file.write_text(json.dumps(plan, indent=2) + "\n", encoding="utf-8")
        state.update_budget(budget.summary_dict())
    outputs["plan_file"] = _repo_rel(plan_file)

    main_sheets = plan.get("mainSheets") or []
    supplements = plan.get("supplements") or []
    total_main = len(main_sheets)
    prev_sheet: Optional[Image.Image] = None
    seq = 1

    for item in main_sheets:
        item_id = f"main_{seq:02d}"
        fname = build_ultimate_filename(
            ult_name, "main", seq, total_main,
            str(item.get("phase", "Phase")),
            str(item.get("title", f"Part{seq}")),
            part_number=int(item.get("partNumber", seq)),
        )
        out_webp = out_dir / f"{fname}.webp"
        state.ensure_item(item_id, kind="ultimate_main", tier="volume", metadata={"file": out_webp.name})

        existing = state.get_item(item_id)
        if resume and existing and existing.get("status") == "done" and out_webp.exists():
            _log(f"[ultimate:{item_id}] Resume: skipping completed {out_webp.name}", args)
            prev_sheet = Image.open(out_webp).convert("RGBA")
            outputs["main"].append(_repo_rel(out_webp))
            seq += 1
            continue

        refs: List[Any] = [ref_sprite]
        if prev_sheet is not None:
            refs.append(prev_sheet)
        prompt = (
            f"12-frame (4x3 landscape) fighting game ULTIMATE character sheet on solid flat {CHROMA_HEX} magenta background.\n"
            f"Start pose (must match end of previous sheet): {item.get('startPose', '')}\n"
            f"End pose: {item.get('endPose', '')}\n"
            f"Action: {item.get('prompt', '')}\n\n"
            + build_move_sheet_prompt(
                fighter_id,
                {"title": item.get("title", "Ultimate"), "action": item.get("prompt", ""), "direction": "East (Right)", "frames": 12, "combat": True},
                age,
                style,
            )
        )
        _log(f"[ultimate:{item_id}] Generating {out_webp.name}...", args)
        raw = client.generate_image(
            prompt,
            reference_images=refs,
            aspect_ratio="16:9",
            tier="volume",
            attempt=0,
            max_retries=max_retries,
        )
        cleaned = clean_magenta_halo(chroma_key_image(raw, CHROMA_HEX))
        save_webp(cleaned, out_webp)
        state.mark_done(item_id, output_path=_repo_rel(out_webp), model_used=client.last_model_used, tier=client.last_tier_used, attempts=1)
        state.update_budget(budget.summary_dict())
        outputs["main"].append(_repo_rel(out_webp))
        prev_sheet = raw
        seq += 1

    for supp in supplements:
        item_id = f"supp_{seq:02d}"
        fname = build_ultimate_filename(
            ult_name, "supplement", seq, total_main, "FX",
            str(supp.get("name", f"FX_{seq}")),
            supplements_part=str(supp.get("supplementsPart", "Main")),
            trigger_timing=str(supp.get("triggerTiming", "S01F01")),
            how_it_joins=str(supp.get("howItJoins", "Overlay")),
        )
        out_webp = out_dir / f"{fname}.webp"
        state.ensure_item(item_id, kind="ultimate_supp", tier="volume", metadata={"file": out_webp.name})

        existing = state.get_item(item_id)
        if resume and existing and existing.get("status") == "done" and out_webp.exists():
            _log(f"[ultimate:{item_id}] Resume: skipping completed {out_webp.name}", args)
            outputs["supplements"].append(_repo_rel(out_webp))
            seq += 1
            continue

        prompt = (
            f"12-frame (4x3 landscape) standalone 2D fighting game VFX/prop sheet on solid flat {CHROMA_HEX} magenta background. "
            f"Type: {supp.get('assetType', 'VFX_Overlay')}. Name: {supp.get('name', 'FX')}. "
            f"Action: {supp.get('prompt', '')}. Zero characters, zero grid lines, zero text."
        )
        _log(f"[ultimate:{item_id}] Generating {out_webp.name}...", args)
        raw = client.generate_image(
            prompt,
            reference_images=[],
            aspect_ratio="16:9",
            tier="volume",
            attempt=0,
            max_retries=max_retries,
        )
        cleaned = clean_magenta_halo(chroma_key_image(raw, CHROMA_HEX))
        save_webp(cleaned, out_webp)
        state.mark_done(item_id, output_path=_repo_rel(out_webp), model_used=client.last_model_used, tier=client.last_tier_used, attempts=1)
        state.update_budget(budget.summary_dict())
        outputs["supplements"].append(_repo_rel(out_webp))
        seq += 1

    dash_rel = _maybe_build_dashboard(
        out_dir,
        f"Ultimate Review — {ult_name}",
        args,
        warnings,
        job_state_path=out_dir / DEFAULT_STATE_FILENAME,
    )
    if dash_rel:
        outputs["dashboard"] = dash_rel
    outputs["job_state"] = _repo_rel(out_dir / DEFAULT_STATE_FILENAME)
    return outputs


# ---------------------------------------------------------------------------
# Subcommand: ultimate
# ---------------------------------------------------------------------------
def cmd_ultimate(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    out_dir = Path(args.out) if args.out else REPO_ROOT / "assets" / "fighters" / args.id / "_ultimate"
    is_plan_only = bool(args.dry_run or args.estimate)

    plan_items: List[Dict[str, Any]] = [
        {"id": f"main_{i:02d}", "kind": "ultimate_main", "tier": "volume"}
        for i in range(1, args.sheets + 1)
    ]
    # Planning typically adds ~2 standalone VFX supplement sheets.
    plan_items.extend([
        {"id": "supp_01", "kind": "ultimate_supp", "tier": "volume"},
        {"id": "supp_02", "kind": "ultimate_supp", "tier": "volume"},
    ])
    estimate = estimate_plan(
        plan_items,
        max_retries=args.max_retries,
        include_qa=not args.skip_qa,
        max_cell_repairs=args.max_cell_repairs,
    )
    # Add 1 planner call to QA count in estimate
    estimate["base_calls"]["qa"] += 1
    estimate["base_calls"]["total"] += 1
    estimate["worst_case_calls"]["qa"] += 1
    estimate["worst_case_calls"]["total"] += 1
    routing = _routing_preview(args, args.max_retries)

    if is_plan_only:
        planner_prompt = build_ultimate_planner_prompt(args.name, args.desc, args.sheets, args.context)
        result = format_job_result(
            kind="ultimate",
            status="dry_run",
            target_id=args.id,
            outputs={
                "out_dir": _repo_rel(out_dir),
                "main_sheets_planned": args.sheets,
                "planned_items": plan_items,
                "routing": routing,
                "estimate": estimate,
                "planner_prompt": planner_prompt,
            },
            budget=estimate,
            metadata={"ultimate_name": args.name, "estimate_only": bool(args.estimate)},
            started_at=started_at,
            finished_at=_utc_now(),
            duration_sec=time.monotonic() - t0,
        )
        human = [
            f"[DRY RUN] Ultimate '{args.name}' ({args.sheets} MAIN sheets + est 2 SUPP VFX) -> {out_dir}",
            f"[DRY RUN] Routing: MAIN/SUPP on volume ({args.volume_model}), escalating to {args.likeness_model} on final retry; planner on {args.qa_model}",
            f"[ESTIMATE] Base calls={estimate['base_calls']['total']} (est ${estimate['estimated_cost_usd']['base']:.3f}) | Worst-case={estimate['worst_case_calls']['total']} (est ${estimate['estimated_cost_usd']['worst_case']:.3f})",
        ]
        if args.dry_run and not args.json:
            human.append("\n--- PLANNER PROMPT ---\n" + planner_prompt)
        _emit_result(result, args, human)
        return 0

    if not args.ref_sprite:
        raise ValueError("--ref-sprite is required for live ultimate generation.")

    out_dir.mkdir(parents=True, exist_ok=True)
    plan_file = out_dir / "ultimate_plan.json"
    state = JobState.load_or_create(
        out_dir,
        job_id=f"ultimate-{args.id}-{_slugify(args.name)}",
        job_type="ultimate",
        metadata={"ultimate_name": args.name, "desc": args.desc, "routing": routing},
    )
    budget, client = _make_budget_and_client(args, state=state, require_client=True)
    assert client is not None

    warnings: List[str] = []
    errors: List[str] = []
    outputs: Dict[str, Any] = {"out_dir": _repo_rel(out_dir), "main": [], "supplements": []}
    status = "ok"

    try:
        outputs = _run_ultimate_sequence(
            fighter_id=args.id,
            ult_name=args.name,
            ult_desc=args.desc,
            sheets=args.sheets,
            context=args.context,
            ref_sprite=Path(args.ref_sprite),
            out_dir=out_dir,
            age=args.age,
            style=args.style,
            max_retries=args.max_retries,
            resume=bool(args.resume),
            client=client,
            budget=budget,
            args=args,
            warnings=warnings,
            routing=routing,
        )
    except BudgetExceededError as exc:
        status = "budget_stopped"
        warnings.append(str(exc))
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())
    except StudioAPIError as exc:
        status = "error"
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())

    outputs.setdefault("job_state", _repo_rel(out_dir / DEFAULT_STATE_FILENAME))

    result = format_job_result(
        kind="ultimate",
        status=status,
        target_id=args.id,
        job_id=state.data.get("job_id"),
        outputs=outputs,
        budget=budget.summary_dict(),
        warnings=warnings,
        errors=errors,
        metadata={"ultimate_name": args.name, "routing": routing},
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [
        f"Ultimate '{args.name}' finished with status={status} ({len(outputs['main'])} main, {len(outputs['supplements'])} supp) -> {out_dir}",
        f"Calls: likeness={budget.likeness_calls}, volume={budget.volume_calls}, qa={budget.qa_calls} (est ${budget.estimated_cost_usd:.3f})",
    ])
    return 0 if status in ("ok", "partial") else 1


# ---------------------------------------------------------------------------
# Subcommand: stage
# ---------------------------------------------------------------------------
def cmd_stage(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    preset_info = WIDE_STAGE_PRESETS[args.preset]
    scene_prompt = args.prompt or str(preset_info.get("defaultPrompt", ""))
    if not scene_prompt:
        raise ValueError("Provide --prompt (or choose a non-custom --preset).")
    ambient_prompt = args.ambient or str(preset_info.get("defaultAmbient", "subtle atmospheric drift and gentle crowd reaction"))
    world_width = args.world_width or int(preset_info["worldWidth"])
    floor_y = args.floor_y or int(preset_info["floorY"])
    out_dir = Path(args.out) if args.out else REPO_ROOT / "assets" / "stages" / args.id
    reaction_props, destructibles = _resolve_stage_props(args)
    is_plan_only = bool(args.dry_run or args.estimate)

    plan_items: List[Dict[str, Any]] = []
    use_target_qa = not bool(getattr(args, "skip_target_qa", False))
    crowd_count_arg = str(getattr(args, "crowd_count", "auto") or "auto").strip().lower()
    if use_target_qa:
        plan_items.append({"id": "target_concept", "kind": "stage_target", "tier": "likeness"})
    for role, label, needs_chroma in PARALLAX_ROLES:
        tier = "likeness" if role in ("sky", "midground-crowd") else "volume"
        plan_items.append({"id": f"layer:{role}", "kind": "stage_layer", "tier": tier, "metadata": {"label": label, "chroma": needs_chroma}})
    if args.include_ambient:
        n_preview = 3 if crowd_count_arg == "auto" else max(1, int(crowd_count_arg))
        for gi in range(n_preview):
            plan_items.append({
                "id": f"crowd:auto_{gi + 1}" if crowd_count_arg == "auto" else f"crowd:group_{gi + 1}",
                "kind": "ambient_crowd",
                "tier": "likeness",
                "metadata": {"crowd_count": crowd_count_arg},
            })
    for prop in reaction_props:
        plan_items.append({"id": f"reaction:{prop}", "kind": "reaction_prop", "tier": "volume"})
    for prop in destructibles:
        for dstate in DESTRUCTIBLE_STATES:
            plan_items.append({"id": f"destructible:{prop}:{dstate}", "kind": "destructible_prop", "tier": "volume"})

    estimate = estimate_plan(plan_items, max_retries=args.max_retries, include_qa=use_target_qa)
    routing = _routing_preview(args, args.max_retries)

    if is_plan_only:
        sample_wide = build_wide_stage_prompt(
            scene_prompt,
            preset=args.preset,
            world_width=world_width,
            floor_y=floor_y,
            ambient_prompt=ambient_prompt,
            art_style=args.style,
            aspect_ratio=args.aspect,
        )
        outputs = {
            "out_dir": _repo_rel(out_dir),
            "preset": args.preset,
            "worldWidth": world_width,
            "floorY": floor_y,
            "aspectRatio": args.aspect,
            "reaction_props": reaction_props,
            "destructibles": destructibles,
            "include_ambient": bool(args.include_ambient),
            "planned_items": plan_items,
            "routing": routing,
            "estimate": estimate,
            "sample_wide_prompt": sample_wide,
        }
        result = format_job_result(
            kind="stage",
            status="dry_run",
            target_id=args.id,
            outputs=outputs,
            budget=estimate,
            metadata={"preset": args.preset, "estimate_only": bool(args.estimate)},
            started_at=started_at,
            finished_at=_utc_now(),
            duration_sec=time.monotonic() - t0,
        )
        human = [
            f"[DRY RUN] Stage '{args.id}' (preset={args.preset}, {world_width}px, floorY={floor_y}, aspect={args.aspect}) -> {out_dir}",
            f"[DRY RUN] Items ({len(plan_items)}): 5 parallax layers, ambient={bool(args.include_ambient)}, reactions={reaction_props}, destructibles={destructibles}",
            f"[ESTIMATE] Base calls={estimate['base_calls']['total']} (est ${estimate['estimated_cost_usd']['base']:.3f}) | Worst-case={estimate['worst_case_calls']['total']} (est ${estimate['estimated_cost_usd']['worst_case']:.3f})",
        ]
        if args.dry_run and not args.json:
            human.append("\n--- SAMPLE WIDE STAGE PROMPT ---\n" + sample_wide)
        _emit_result(result, args, human)
        return 0

    out_dir.mkdir(parents=True, exist_ok=True)
    state = JobState.load_or_create(
        out_dir,
        job_id=f"stage-{args.id}",
        job_type="stage",
        items=plan_items,
        metadata={"preset": args.preset, "worldWidth": world_width, "floorY": floor_y, "routing": routing},
    )
    budget, client = _make_budget_and_client(args, state=state, require_client=True)
    assert client is not None

    warnings: List[str] = []
    errors: List[str] = []
    status = "ok"
    stage_meta: Dict[str, Any] = {
        "id": args.id,
        "name": str(preset_info.get("name", args.id.upper())),
        "subtitle": str(preset_info.get("subtitle", "Custom Stage")),
        "preset": args.preset,
        "prompt": scene_prompt,
        "ambient": ambient_prompt,
        "accent": str(preset_info.get("accent", "#f59e0b")),
        "aspectRatio": args.aspect,
        "worldWidth": world_width,
        "floorY": floor_y,
        "layers": {},
        "animations": {},
        "crowds": [],
        "layerSeamScores": {},
        "reactionProps": [],
        "destructibles": [],
        "targetConcept": None,
        "targetQa": None,
    }
    composite_img: Optional[Image.Image] = None
    target_concept_img: Optional[Image.Image] = None

    try:
        # 0. Generate optimistic full-scene TARGET CONCEPT first!
        if use_target_qa:
            tc_path = out_dir / "target_concept.webp"
            if args.resume and tc_path.exists():
                _log("[target_concept] Resume: loading existing target concept.", args)
                target_concept_img = Image.open(tc_path).convert("RGBA")
            else:
                _log("[target_concept] Generating optimistic target reference image (likeness tier)...", args)
                tc_prompt = build_stage_target_concept_prompt(
                    scene_prompt,
                    world_width=world_width,
                    floor_y=floor_y,
                    ambient_prompt=ambient_prompt,
                    art_style=args.style,
                    aspect_ratio=args.aspect,
                )
                target_concept_img = client.generate_image(
                    tc_prompt,
                    aspect_ratio=args.aspect,
                    tier="likeness",
                    attempt=0,
                    max_retries=args.max_retries,
                )
                save_webp(target_concept_img, tc_path)
                state.mark_done("target_concept", output_path=_repo_rel(tc_path), model_used=client.last_model_used, tier="likeness", attempts=1)
                state.update_budget(budget.summary_dict())
            stage_meta["targetConcept"] = f"assets/stages/{args.id}/target_concept.webp"

        layer_refs = [target_concept_img] if target_concept_img is not None else []
        for role, label, needs_chroma in PARALLAX_ROLES:
            item_id = f"layer:{role}"
            layer_path = out_dir / f"{role}.webp"
            tier = "likeness" if role in ("sky", "midground-crowd") else "volume"
            if args.resume and state.get_item(item_id) and state.get_item(item_id).get("status") == "done" and layer_path.exists():  # type: ignore[union-attr]
                _log(f"[{item_id}] Resume: skipping completed {layer_path.name}", args)
                img = Image.open(layer_path).convert("RGBA")
            else:
                _log(f"[{item_id}] Generating {label} ({tier} tier)...", args)
                if role == "sky":
                    prompt = build_wide_stage_prompt(
                        scene_prompt,
                        preset=args.preset,
                        world_width=world_width,
                        floor_y=floor_y,
                        ambient_prompt=ambient_prompt,
                        art_style=args.style,
                        aspect_ratio=args.aspect,
                        layer_role="sky",
                    )
                else:
                    prompt = build_depth_layer_prompt(role, scene_prompt, ambient_prompt, args.style, args.aspect)
                img = client.generate_image(
                    prompt,
                    reference_images=layer_refs,
                    aspect_ratio=args.aspect,
                    tier=tier,
                    attempt=0,
                    max_retries=args.max_retries,
                )
                if needs_chroma:
                    img = clean_magenta_halo(chroma_key_image(img, CHROMA_HEX))
                save_webp(img, layer_path)
                state.mark_done(item_id, output_path=_repo_rel(layer_path), model_used=client.last_model_used, tier=tier, attempts=1)
                state.update_budget(budget.summary_dict())

            score = round(float(compute_seam_score(img)), 2)
            stage_meta["layerSeamScores"][role] = score
            if role == "sky":
                stage_meta["seamScore"] = score
                if score > 25.0:
                    warnings.append(f"Sky horizontal seam score is elevated ({score:.1f} > 25.0); review tile edges in dashboard.")
            stage_meta["layers"][role] = f"assets/stages/{args.id}/{role}.webp"

            rgba = img.convert("RGBA")
            if composite_img is None:
                composite_img = rgba.copy()
            else:
                resized = rgba.resize(composite_img.size, Image.Resampling.LANCZOS)
                composite_img = Image.alpha_composite(composite_img, resized)

        if composite_img is not None:
            thumb_path = out_dir / "thumb.jpg"
            make_stage_thumb(composite_img, size=(480, 270), out_path=thumb_path)
            stage_meta["thumb"] = f"assets/stages/{args.id}/thumb.jpg"

        # Limitless distinct animated crowd groups planned from target_concept (NO hardcoded 1 or 2 limit!)
        if args.include_ambient:
            planned_groups: List[Dict[str, object]] = []
            if target_concept_img is not None:
                _log(f"[crowds] Planning distinct crowd groups from target concept (count={crowd_count_arg})...", args)
                planned_groups = plan_stage_crowds(
                    client,
                    target_concept_img,
                    scene_prompt,
                    world_width=world_width,
                    floor_y=floor_y,
                    requested_count=crowd_count_arg,
                )
            if not planned_groups:
                fallback_n = 3 if crowd_count_arg == "auto" else max(1, int(crowd_count_arg))
                for gi in range(fallback_n):
                    planned_groups.append({
                        "id": f"crowd_group_{gi + 1}",
                        "label": f"Crowd Group {gi + 1}",
                        "description": f"Distinct non-chibi spectators for section {gi + 1} of {fallback_n} ({ambient_prompt}); zero duplicates with other groups.",
                        "xPct": (gi + 1) / (fallback_n + 1),
                        "footYPct": 0.72,
                        "adultHeightPx": 248,
                        "frames": 12,
                    })

            for g in planned_groups:
                gid = str(g["id"])
                item_id = f"crowd:{gid}"
                c_path = out_dir / f"{gid}.webp"
                frames_n = int(g.get("frames", 12))
                if args.resume and state.get_item(item_id) and state.get_item(item_id).get("status") == "done" and c_path.exists():  # type: ignore[union-attr]
                    _log(f"[{item_id}] Resume: skipping completed crowd strip.", args)
                else:
                    _log(f"[{item_id}] Generating {frames_n}-frame distinct crowd '{g['label']}' (likeness tier)...", args)
                    act_txt = str(g.get("activity") or ambient_prompt).strip()
                    react_txt = str(g.get("reaction") or "reacts with surprise, laughter, or cheers").strip()
                    c_prompt = (
                        f"Create a crisp {frames_n}-frame horizontal/grid animation sprite sheet "
                        f"matching the exact realistic non-chibi comic-ink proportions and lighting of the target concept.\n"
                        f"GROUP: {g['description']}\n"
                        f"EVERYDAY ACTIVITY (do NOT just stand staring at the camera clapping!): {act_txt}.\n"
                        f"BIG-HIT / KO REACTION (peak frames of loop): {react_txt}.\n"
                        f"STRICT UNIQUENESS: NEVER duplicate faces, poses, or outfits from any other group ({g.get('distinctFrom', [])}).\n"
                        f"Solid flat {CHROMA_HEX} magenta background, zero grass, zero ground shadows, zero text, zero grid lines."
                    )
                    c_raw = client.generate_image(
                        c_prompt,
                        reference_images=layer_refs,
                        aspect_ratio="16:9",
                        tier="likeness",
                        attempt=0,
                        max_retries=args.max_retries,
                    )
                    c_clean = clean_magenta_halo(chroma_key_image(c_raw, CHROMA_HEX))
                    save_webp(c_clean, c_path)
                    state.mark_done(item_id, output_path=_repo_rel(c_path), model_used=client.last_model_used, tier="likeness", attempts=1)
                    state.update_budget(budget.summary_dict())
                rel_src = f"assets/stages/{args.id}/{gid}.webp"
                stage_meta["crowds"].append({
                    **g,
                    "src": rel_src,
                })
                stage_meta["animations"][gid] = {
                    "src": f"{gid}.webp",
                    "frames": frames_n,
                    "fps": 10,
                    "loop": True,
                    "tier": "likeness",
                }

        # Run final composite vs target_concept discrepancy QA!
        if use_target_qa and target_concept_img is not None and composite_img is not None:
            comp_path = out_dir / "final_composite.jpg"
            composite_img.convert("RGB").save(comp_path, "JPEG", quality=90)
            _log("[target_qa] Comparing final assembled stage against target_concept.webp...", args)
            qa_report = compare_stage_to_target(client, target_concept_img, composite_img, scene_prompt)
            stage_meta["targetQa"] = qa_report
            if not qa_report.get("pass"):
                warnings.append(f"Stage QA flagged discrepancies vs target (score={qa_report.get('score')}): {qa_report.get('summary')}")

        for idx, prop in enumerate(reaction_props):
            item_id = f"reaction:{prop}"
            r_path = out_dir / f"reaction_{prop}.webp"
            if args.resume and state.get_item(item_id) and state.get_item(item_id).get("status") == "done" and r_path.exists():  # type: ignore[union-attr]
                _log(f"[{item_id}] Resume: skipping completed prop.", args)
            else:
                _log(f"[{item_id}] Generating reaction prop '{prop}' (volume tier)...", args)
                r_raw = client.generate_image(
                    build_reaction_prop_prompt(prop, scene_prompt=scene_prompt, art_style=args.style),
                    aspect_ratio="1:1",
                    tier="volume",
                    attempt=0,
                    max_retries=args.max_retries,
                )
                r_clean = clean_magenta_halo(chroma_key_image(r_raw, CHROMA_HEX))
                save_webp(r_clean, r_path)
                state.mark_done(item_id, output_path=_repo_rel(r_path), model_used=client.last_model_used, tier="volume", attempts=1)
                state.update_budget(budget.summary_dict())
            x_pos = int(world_width * (0.28 + 0.44 * (idx / max(1, len(reaction_props) - 1)))) if len(reaction_props) > 1 else int(world_width * 0.5)
            stage_meta["reactionProps"].append({
                "id": prop,
                "src": f"assets/stages/{args.id}/reaction_{prop}.webp",
                "x": x_pos,
                "w": 110,
                "h": 110,
            })

        for idx, prop in enumerate(destructibles):
            state_imgs: Dict[str, Image.Image] = {}
            for dstate in DESTRUCTIBLE_STATES:
                item_id = f"destructible:{prop}:{dstate}"
                _log(f"[{item_id}] Generating destructible '{prop}' state='{dstate}' (volume tier)...", args)
                d_raw = client.generate_image(
                    build_destructible_prop_prompt(prop, state=dstate, scene_prompt=scene_prompt, art_style=args.style),
                    aspect_ratio="1:1",
                    tier="volume",
                    attempt=0,
                    max_retries=args.max_retries,
                )
                state_imgs[dstate] = clean_magenta_halo(chroma_key_image(d_raw, CHROMA_HEX))
                state.mark_done(item_id, output_path=_repo_rel(out_dir / f"{prop}_{dstate}.webp"), model_used=client.last_model_used, tier="volume", attempts=1)
                state.update_budget(budget.summary_dict())

            packed = pack_destructible_states(
                state_imgs["intact"],
                state_imgs["cracked"],
                state_imgs["debris"],
                out_dir,
                prop,
                asset_rel_prefix=f"assets/stages/{args.id}",
            )
            x_pos = int(world_width * (0.32 + 0.36 * (idx / max(1, len(destructibles) - 1)))) if len(destructibles) > 1 else int(world_width * 0.5)
            packed.update({"x": x_pos, "w": 96, "h": 96, "hp": 2})
            stage_meta["destructibles"].append(packed)

    except BudgetExceededError as exc:
        status = "budget_stopped"
        warnings.append(str(exc))
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())
    except StudioAPIError as exc:
        status = "error"
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())

    layers_path = out_dir / "stage_layers.json"
    layers_path.write_text(json.dumps(stage_meta, indent=2) + "\n", encoding="utf-8")

    scaffold_path = out_dir / "stage_scaffold.js"
    try:
        scaffold_path.write_text(build_stage_data_snippet(stage_meta) + "\n", encoding="utf-8")
    except Exception as exc:
        warnings.append(f"stage_scaffold generation skipped: {exc}")

    dash_rel = _maybe_build_dashboard(
        out_dir,
        f"Stage Review — {args.id}",
        args,
        warnings,
        job_state_path=out_dir / DEFAULT_STATE_FILENAME,
    )
    outputs: Dict[str, Any] = {
        "out_dir": _repo_rel(out_dir),
        "stage_layers": _repo_rel(layers_path),
        "stage_scaffold": _repo_rel(scaffold_path) if scaffold_path.exists() else None,
        "thumb": stage_meta.get("thumb"),
        "seamScore": stage_meta.get("seamScore"),
        "layerSeamScores": stage_meta.get("layerSeamScores"),
        "destructibles": stage_meta.get("destructibles"),
        "reactionProps": stage_meta.get("reactionProps"),
        "job_state": _repo_rel(out_dir / DEFAULT_STATE_FILENAME),
    }
    if dash_rel:
        outputs["dashboard"] = dash_rel

    result = format_job_result(
        kind="stage",
        status=status,
        target_id=args.id,
        job_id=f"stage-{args.id}",
        outputs=outputs,
        budget=budget.summary_dict(),
        warnings=warnings,
        errors=errors,
        metadata={"preset": args.preset, "worldWidth": world_width, "floorY": floor_y},
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [
        f"Stage '{args.id}' finished with status={status} -> {out_dir}",
        f"Seam score (sky): {stage_meta.get('seamScore')} | Layers: {layers_path} | Scaffold: {scaffold_path}",
    ])
    return 0 if status in ("ok", "partial") else 1


# ---------------------------------------------------------------------------
# Subcommand: vfx-pack
# ---------------------------------------------------------------------------
def cmd_vfx_pack(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    out_dir = Path(args.out) if args.out else REPO_ROOT / "assets" / "sfx" / "vfx"
    selected_specs = list(SHARED_VFX_PACK)
    if args.items:
        want = set(_parse_csv(args.items))
        by_key = {str(v["key"]): v for v in SHARED_VFX_PACK}
        unknown = sorted(want - set(by_key.keys()))
        if unknown:
            raise ValueError(f"Unknown VFX pack key(s): {', '.join(unknown)}. Valid: {', '.join(sorted(by_key))}")
        selected_specs = [v for v in SHARED_VFX_PACK if str(v["key"]) in want]

    plan_items = [
        {"id": str(v["key"]), "kind": "vfx", "tier": str(v.get("tier", "volume")), "metadata": {"frames": int(v["frames"]), "fps": int(v["fps"])}}
        for v in selected_specs
    ]
    estimate = estimate_plan(plan_items, max_retries=args.max_retries, include_qa=not args.skip_qa)
    routing = _routing_preview(args, args.max_retries)

    if args.dry_run or args.estimate:
        sample_prompt = build_vfx_prompt(selected_specs[0], style=args.style, accent_hint=args.accent_hint) if selected_specs else ""
        result = format_job_result(
            kind="vfx-pack",
            status="dry_run",
            target_id="shared_vfx_pack",
            outputs={
                "out_dir": _repo_rel(out_dir),
                "keys": [str(v["key"]) for v in selected_specs],
                "planned_items": plan_items,
                "routing": routing,
                "estimate": estimate,
                "sample_prompt": sample_prompt,
            },
            budget=estimate,
            metadata={"estimate_only": bool(args.estimate)},
            started_at=started_at,
            finished_at=_utc_now(),
            duration_sec=time.monotonic() - t0,
        )
        human = [
            f"[DRY RUN] SHARED_VFX_PACK ({len(selected_specs)} items, all volume tier) -> {out_dir}",
            f"[DRY RUN] Keys: {[v['key'] for v in selected_specs]}",
            f"[ESTIMATE] Base calls={estimate['base_calls']['total']} (est ${estimate['estimated_cost_usd']['base']:.3f}) | Worst-case={estimate['worst_case_calls']['total']} (est ${estimate['estimated_cost_usd']['worst_case']:.3f})",
        ]
        if args.dry_run and not args.json and sample_prompt:
            human.append("\n--- SAMPLE VFX PROMPT ---\n" + sample_prompt)
        _emit_result(result, args, human)
        return 0

    out_dir.mkdir(parents=True, exist_ok=True)
    state = JobState.load_or_create(
        out_dir,
        job_id="shared-vfx-pack",
        job_type="vfx-pack",
        items=plan_items,
        metadata={"routing": routing},
    )
    budget, client = _make_budget_and_client(args, state=state, require_client=True)
    assert client is not None

    warnings: List[str] = []
    errors: List[str] = []
    manifest_entries: Dict[str, Any] = {}
    vfx_manifest_path = out_dir / "vfx_manifest.json"
    if vfx_manifest_path.exists():
        try:
            manifest_entries = json.loads(vfx_manifest_path.read_text(encoding="utf-8")).get("vfx", {})
        except Exception:
            manifest_entries = {}
    status = "ok"

    try:
        for spec in selected_specs:
            key = str(spec["key"])
            frames_n = int(spec["frames"])
            grid = get_grid_for_frame_count(frames_n)
            out_webp = out_dir / f"{key}.webp"
            if args.resume and state.get_item(key) and state.get_item(key).get("status") == "done" and out_webp.exists():  # type: ignore[union-attr]
                _log(f"[{key}] Resume: skipping completed VFX.", args)
                continue
            _log(f"[{key}] Generating shared VFX ({frames_n}f, volume tier)...", args)
            prompt = build_vfx_prompt(spec, style=args.style, accent_hint=args.accent_hint)
            raw = client.generate_image(
                prompt,
                reference_images=[],
                aspect_ratio=str(spec.get("aspectRatio", grid["aspectRatio"])),
                tier="volume",
                attempt=0,
                max_retries=args.max_retries,
            )
            cleaned = clean_magenta_halo(chroma_key_image(raw, CHROMA_HEX))
            sliced = slice_grid(cleaned, int(grid["cols"]), int(grid["rows"]), frames_n)
            strip, _ = align_and_pack_strip(sliced, cell_w=256, cell_h=256, anchor_x=128, baseline_y=220, target_height=200)
            save_webp(strip, out_webp)
            manifest_entries[key] = {
                "src": str(spec.get("src", f"assets/sfx/vfx/{key}.webp")),
                "frames": frames_n,
                "fps": int(spec["fps"]),
                "loop": bool(spec.get("loop", False)),
                "blendMode": str(spec.get("blendMode", "screen")),
                "tintable": bool(spec.get("tintable", True)),
            }
            state.mark_done(key, output_path=_repo_rel(out_webp), model_used=client.last_model_used, tier="volume", attempts=1)
            state.update_budget(budget.summary_dict())
    except BudgetExceededError as exc:
        status = "budget_stopped"
        warnings.append(str(exc))
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())
    except StudioAPIError as exc:
        status = "error"
        errors.append(str(exc))
        state.update_budget(budget.summary_dict())

    vfx_manifest_path.write_text(json.dumps({"schema_version": "2.0", "vfx": manifest_entries}, indent=2) + "\n", encoding="utf-8")
    dash_rel = _maybe_build_dashboard(
        out_dir,
        "Shared VFX Pack Review",
        args,
        warnings,
        job_state_path=out_dir / DEFAULT_STATE_FILENAME,
    )
    outputs: Dict[str, Any] = {
        "out_dir": _repo_rel(out_dir),
        "vfx_manifest": _repo_rel(vfx_manifest_path),
        "generated_keys": sorted(manifest_entries.keys()),
        "job_state": _repo_rel(out_dir / DEFAULT_STATE_FILENAME),
    }
    if dash_rel:
        outputs["dashboard"] = dash_rel

    result = format_job_result(
        kind="vfx-pack",
        status=status,
        target_id="shared_vfx_pack",
        job_id="shared-vfx-pack",
        outputs=outputs,
        budget=budget.summary_dict(),
        warnings=warnings,
        errors=errors,
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [
        f"SHARED_VFX_PACK finished with status={status} ({len(manifest_entries)} items) -> {out_dir}",
        f"Manifest: {vfx_manifest_path}",
    ])
    return 0 if status in ("ok", "partial") else 1


# ---------------------------------------------------------------------------
# Subcommand: ingest
# ---------------------------------------------------------------------------
def cmd_ingest(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    input_dir = Path(args.input)
    out_dir = Path(args.out) if args.out else REPO_ROOT / "assets" / "fighters" / args.id
    flip_map = _parse_flip_map(args.flip_map)
    is_dry = bool(args.dry_run or args.estimate)
    skip_qa = not bool(args.run_qa)

    client: Optional[GeminiClient] = None
    budget: Optional[BudgetGuard] = None
    if not is_dry and not skip_qa:
        budget, client = _make_budget_and_client(args, require_client=True)

    summary = ingest_raw_sheets(
        input_dir,
        args.id,
        out_dir=out_dir,
        age=args.age,
        target_height=args.target_height,
        flip_map=flip_map or None,
        client=client,
        skip_qa=skip_qa,
        max_cell_repairs=args.max_cell_repairs,
        dry_run=is_dry,
    )
    if budget is None and args.estimate:
        matched = summary.get("matched") or []
        est_items = [{"id": str(m.get("key", "item")), "kind": "move", "tier": "volume"} for m in matched]
        budget_info = estimate_plan(est_items, max_retries=0, include_qa=not skip_qa, max_cell_repairs=args.max_cell_repairs)
    elif budget is not None:
        budget_info = budget.summary_dict()
    else:
        budget_info = None

    warnings: List[str] = []
    if summary.get("unmatched"):
        warnings.append(f"{len(summary['unmatched'])} unmatched file(s) were skipped instead of guessed.")

    result = format_job_result(
        kind="ingest",
        status="dry_run" if is_dry else "ok",
        target_id=args.id,
        outputs=summary,
        budget=budget_info,
        warnings=warnings,
        metadata={"input_dir": str(input_dir), "skip_qa": skip_qa},
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [
        f"{'[DRY RUN] ' if is_dry else ''}Ingested raw sheets for '{args.id}' from {input_dir} -> {out_dir}",
        f"Matched: {len(summary.get('matched', []))} | Processed: {len(summary.get('processed', []))} | Unmatched: {len(summary.get('unmatched', []))}",
    ])
    return 0


# ---------------------------------------------------------------------------
# Subcommand: apply-review
# ---------------------------------------------------------------------------
def cmd_apply_review(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    out_dir = Path(args.dir)
    overrides_path = Path(args.overrides)
    raw_overrides = json.loads(overrides_path.read_text(encoding="utf-8"))
    validated = validate_review_overrides(raw_overrides)
    entries = validated.get("overrides", {})

    if args.dry_run or args.estimate:
        decisions: Dict[str, int] = {"approved": 0, "rejected": 0, "pending": 0}
        flips = 0
        for ov in entries.values():
            dec = str(ov.get("decision", "pending"))
            decisions[dec] = decisions.get(dec, 0) + 1
            if ov.get("flipX"):
                flips += 1
        result = format_job_result(
            kind="apply-review",
            status="dry_run",
            target_id=str(validated.get("targetId") or out_dir.name),
            outputs={
                "out_dir": _repo_rel(out_dir),
                "overrides_file": str(overrides_path),
                "entry_count": len(entries),
                "decisions": decisions,
                "flips": flips,
            },
            started_at=started_at,
            finished_at=_utc_now(),
            duration_sec=time.monotonic() - t0,
        )
        _emit_result(result, args, [
            f"[DRY RUN] Would apply {len(entries)} override(s) from {overrides_path} to {out_dir}",
            f"Decisions: {decisions} | Horizontal flips: {flips}",
        ])
        return 0

    applied = apply_review_overrides(out_dir, overrides_path)
    warnings: List[str] = []
    if not args.no_dashboard:
        dash_rel = _maybe_build_dashboard(
            out_dir,
            f"Review — {out_dir.name}",
            args,
            warnings,
            job_state_path=out_dir / DEFAULT_STATE_FILENAME if (out_dir / DEFAULT_STATE_FILENAME).exists() else None,
        )
        if dash_rel:
            applied["dashboard"] = dash_rel

    result = format_job_result(
        kind="apply-review",
        status="ok",
        target_id=str(validated.get("targetId") or out_dir.name),
        outputs=applied,
        warnings=warnings,
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [
        f"Applied review overrides from {overrides_path} -> {out_dir}",
        json.dumps(applied, indent=2),
    ])
    return 0


# ---------------------------------------------------------------------------
# Subcommand: scaffold
# ---------------------------------------------------------------------------
def cmd_scaffold(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    src = Path(args.input)
    if src.is_dir():
        candidate = src / ("manifest.json" if args.kind == "fighter" else "stage_layers.json")
        if not candidate.exists():
            raise FileNotFoundError(f"Expected {candidate} inside directory {src}")
        src = candidate

    if not src.exists():
        raise FileNotFoundError(f"Scaffold input not found: {src}")

    data = json.loads(src.read_text(encoding="utf-8"))
    if args.kind == "fighter":
        snippet = build_fighter_data_snippet(data)
    else:
        snippet = build_stage_data_snippet(data)

    written_path: Optional[str] = None
    if args.out and not args.dry_run:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(snippet + "\n", encoding="utf-8")
        written_path = _repo_rel(out_path)

    result = format_job_result(
        kind="scaffold",
        status="dry_run" if args.dry_run else "ok",
        target_id=str(data.get("id", src.parent.name)),
        outputs={
            "kind": args.kind,
            "input": _repo_rel(src),
            "out_file": written_path,
            "snippet": snippet,
            "js_data_modified": False,
        },
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [snippet])
    return 0


# ---------------------------------------------------------------------------
# Subcommand: dashboard
# ---------------------------------------------------------------------------
def cmd_dashboard(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    out_dir = Path(args.dir)
    job_state_path = Path(args.job_state) if args.job_state else None
    out_html = Path(args.out_html) if args.out_html else (out_dir / "review_dashboard.html")

    if args.dry_run or args.estimate:
        result = format_job_result(
            kind="dashboard",
            status="dry_run",
            target_id=out_dir.name,
            outputs={"out_dir": _repo_rel(out_dir), "out_html": _repo_rel(out_html), "title": args.title},
            started_at=started_at,
            finished_at=_utc_now(),
            duration_sec=time.monotonic() - t0,
        )
        _emit_result(result, args, [f"[DRY RUN] Would build self-contained dashboard for {out_dir} -> {out_html}"])
        return 0

    built = build_review_dashboard(
        out_dir,
        title=args.title,
        job_state_path=job_state_path,
        out_html=out_html,
    )
    result = format_job_result(
        kind="dashboard",
        status="ok",
        target_id=out_dir.name,
        outputs={"out_dir": _repo_rel(out_dir), "dashboard": _repo_rel(built), "bytes": built.stat().st_size},
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [f"Built offline phone dashboard -> {built} ({built.stat().st_size:,} bytes)"])
    return 0


# ---------------------------------------------------------------------------
# Subcommand: status
# ---------------------------------------------------------------------------
def cmd_status(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    target_dir = Path(args.dir)
    state_path = Path(args.job_state) if args.job_state else target_dir / DEFAULT_STATE_FILENAME
    if not state_path.exists():
        raise FileNotFoundError(f"job_state.json not found at {state_path}")

    state = JobState.load_or_create(state_path.parent, state_filename=state_path.name, auto_save=False)
    summary = state.summary_dict()
    counts = summary.get("counts_by_status", {})
    budget_summary = summary.get("budget") or {}
    result = format_job_result(
        kind="status",
        status="ok",
        target_id=str(summary.get("job_id") or target_dir.name),
        job_id=str(summary.get("job_id") or ""),
        outputs=summary,
        budget=budget_summary or None,
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    human = [
        f"Job: {summary.get('job_id')} ({summary.get('job_type')}) | {state_path}",
        f"Items: total={summary.get('total_items')} done={counts.get('done', 0)} pending={counts.get('pending', 0)} needs_review={counts.get('needs_review', 0)} failed={counts.get('failed', 0)} skipped={counts.get('skipped', 0)}",
    ]
    if budget_summary:
        human.append(
            f"Calls: likeness={budget_summary.get('likeness_calls', 0)} volume={budget_summary.get('volume_calls', 0)} qa={budget_summary.get('qa_calls', 0)} (est ${budget_summary.get('estimated_cost_usd', 0.0):.3f})"
        )
    _emit_result(result, args, human)
    return 0


# ---------------------------------------------------------------------------
# Subcommand: postprocess
# ---------------------------------------------------------------------------
def cmd_postprocess(args: argparse.Namespace) -> int:
    started_at = _utc_now()
    t0 = time.monotonic()
    in_path = Path(args.input)
    out_path = Path(args.out)

    if args.dry_run or args.estimate:
        result = format_job_result(
            kind="postprocess",
            status="dry_run",
            target_id=out_path.stem,
            outputs={
                "input": str(in_path),
                "out": str(out_path),
                "cols": args.cols,
                "rows": args.rows,
                "frames": args.frames or (args.cols * args.rows),
                "cell_w": args.cell_w,
                "cell_h": args.cell_h,
                "anchor_x": args.anchor_x,
                "baseline_y": args.baseline_y,
                "target_height": args.target_height,
                "chroma": None if args.no_chroma else args.chroma,
                "flip": bool(args.flip),
            },
            started_at=started_at,
            finished_at=_utc_now(),
            duration_sec=time.monotonic() - t0,
        )
        _emit_result(result, args, [f"[DRY RUN] Would postprocess {in_path} ({args.cols}x{args.rows}) -> {out_path}"])
        return 0

    img = Image.open(in_path).convert("RGBA")
    if not args.no_chroma:
        img = chroma_key_image(img, args.chroma)
        if args.chroma.upper() == "#FF00FF":
            img = clean_magenta_halo(img)
    frames = slice_grid(img, args.cols, args.rows, args.frames)
    strip, scale = align_and_pack_strip(
        frames,
        cell_w=args.cell_w,
        cell_h=args.cell_h,
        anchor_x=args.anchor_x,
        baseline_y=args.baseline_y,
        target_height=args.target_height,
        flip_x=args.flip,
    )
    aligned_frames = slice_grid(strip, len(frames), 1, len(frames))
    hint = estimate_contact_and_hitbox(
        aligned_frames,
        cell_w=args.cell_w,
        cell_h=args.cell_h,
        anchor_x=args.anchor_x,
        baseline_y=args.baseline_y,
        target_height=args.target_height,
    )
    save_webp(strip, out_path)
    outputs = {
        "out": str(out_path),
        "width": strip.width,
        "height": strip.height,
        "frames": len(frames),
        "scale": scale,
        "contactFrame": hint.get("contactFrame"),
        "hitbox": hint.get("hitbox"),
        "reachPx": hint.get("reachPx"),
    }
    result = format_job_result(
        kind="postprocess",
        status="ok",
        target_id=out_path.stem,
        outputs=outputs,
        started_at=started_at,
        finished_at=_utc_now(),
        duration_sec=time.monotonic() - t0,
    )
    _emit_result(result, args, [
        f"Saved {out_path} ({strip.width}x{strip.height}, {len(frames)} frames, scale={scale}, contactFrame={hint.get('contactFrame')}, reachPx={hint.get('reachPx')})",
    ])
    return 0


# ---------------------------------------------------------------------------
# Parser & Entry Point
# ---------------------------------------------------------------------------
def _build_global_parent(*, with_defaults: bool) -> argparse.ArgumentParser:
    d = (lambda val: val) if with_defaults else (lambda _val: argparse.SUPPRESS)
    gp = argparse.ArgumentParser(add_help=False)
    gp.add_argument("--likeness-model", default=d(DEFAULT_LIKENESS_MODEL), help="High-fidelity identity/keyframe image model")
    gp.add_argument("--volume-model", default=d(DEFAULT_VOLUME_MODEL), help="Fast volume image model for moves/FX/loops")
    gp.add_argument("--qa-model", default=d(DEFAULT_QA_MODEL), help="Vision QA & ultimate planner model")
    gp.add_argument("--style", default=d(DEFAULT_ART_STYLE), help="Shared art style prompt")
    gp.add_argument("--max-calls", type=int, default=d(None), help="Hard cap on total paid image calls")
    gp.add_argument("--max-likeness-calls", type=int, default=d(None), help="Hard cap on paid likeness-tier image calls")
    gp.add_argument("--estimate", action="store_true", default=d(False), help="Plan & estimate calls/cost with zero API calls")
    gp.add_argument("--json", action="store_true", default=d(False), help="Emit strict JSON matching schemas.format_job_result")
    return gp


def build_parser() -> argparse.ArgumentParser:
    root_globals = _build_global_parent(with_defaults=True)
    sub_globals = _build_global_parent(with_defaults=False)

    p = argparse.ArgumentParser(
        description="Flow Studio v2 — AI-agent-first JSON CLI for sprites, ultimates, stages & VFX",
        parents=[root_globals],
    )
    sub = p.add_subparsers(dest="cmd", required=True)

    # 1. fighter
    pf = sub.add_parser("fighter", parents=[sub_globals], help="Generate fighter pack + QA/repair + manifest.json + dashboard")
    pf.add_argument("--id", required=True)
    pf.add_argument("--name", required=True)
    pf.add_argument("--photo", default="", help="Reference photo (required on live run if --ref-sprite does not exist)")
    pf.add_argument("--ref-sprite", default="")
    pf.add_argument("--age", choices=sorted(FIGHTER_AGE_OPTIONS.keys()), default="adult")
    pf.add_argument("--target-height", type=int, default=0)
    pf.add_argument("--core-only", action="store_true")
    pf.add_argument("--smash-v2", action="store_true", help="Generate just the Smash V2 expansion & renamed moves (incl. 4 Air Specials, tilts, dash attack, 3-hit jab, full airs, grab/throws, chargeHold & bounces)")
    pf.add_argument("--smash-v2-pack", action="store_true", help="Generate the full lean zero-duplicate Smash V2 fighter pack (66 move sheets incl. 3 universal reactions + full un-streamlined multi-sheet Ultimate)")
    pf.add_argument("--include-ultimate", action="store_true", help="Include the full un-streamlined multi-sheet Ultimate workflow inside the fighter pack (enabled automatically with --smash-v2-pack)")
    pf.add_argument("--ultimate-name", default="", help="Override Ultimate name (auto-loaded from js/data.js specs for the 10 family fighters)")
    pf.add_argument("--ultimate-desc", default="", help="Override Ultimate description")
    pf.add_argument("--ultimate-sheets", type=int, default=0, help="Number of sequential 12-cell MAIN Ultimate sheets (default 3)")
    pf.add_argument("--archetype", default="", help="Override playstyle archetype (auto-loaded for existing 10 family fighters)")
    pf.add_argument("--fighting-style", default="", help="Custom description of how this fighter moves/attacks (prevents generic karate clones)")
    pf.add_argument("--posture", default="", help="Custom idle posture & energy description")
    pf.add_argument("--props", default="", help="Custom signature props / visual flair")
    pf.add_argument("--strengths", default="", help="Matchup strengths")
    pf.add_argument("--weaknesses", default="", help="Exploitable matchup weaknesses")
    pf.add_argument("--moves", default="", help="Comma-separated manifest keys")
    pf.add_argument("--notes", default="")
    pf.add_argument("--accent-color", default="#f59e0b")
    pf.add_argument("--include-portraits", action="store_true", help="Generate likeness-tier 256x256 portrait.png")
    pf.add_argument("--include-vn", action="store_true", help="Generate 6 likeness-tier VN expression busts")
    pf.add_argument("--include-cutin", action="store_true", help="Generate likeness-tier heavy-hit cutIn.webp banner")
    pf.add_argument("--include-fx", action="store_true", help="Generate standalone volume-tier per-fighter FX sheets")
    pf.add_argument("--fx-props", default="", help="Comma-separated custom FX sheet keys (implies --include-fx)")
    pf.add_argument("--max-retries", type=int, default=2)
    pf.add_argument("--max-cell-repairs", type=int, default=2)
    pf.add_argument("--skip-qa", action="store_true")
    pf.add_argument("--resume", action="store_true", help="Resume from job_state.json skipping completed items")
    pf.add_argument("--dashboard", action="store_true", help="Generate self-contained offline phone HTML dashboard")
    pf.add_argument("--out", default="")
    pf.add_argument("--dry-run", action="store_true")
    pf.set_defaults(func=cmd_fighter)

    # 2. ultimate
    pu = sub.add_parser("ultimate", parents=[sub_globals], help="Plan & generate sequential 12-cell MAIN + SUPP VFX sheets")
    pu.add_argument("--id", required=True)
    pu.add_argument("--name", required=True)
    pu.add_argument("--desc", required=True)
    pu.add_argument("--ref-sprite", default="", help="Locked reference sprite (required on live run)")
    pu.add_argument("--context", default="")
    pu.add_argument("--sheets", type=int, default=5)
    pu.add_argument("--age", choices=sorted(FIGHTER_AGE_OPTIONS.keys()), default="adult")
    pu.add_argument("--max-retries", type=int, default=2)
    pu.add_argument("--max-cell-repairs", type=int, default=2)
    pu.add_argument("--skip-qa", action="store_true")
    pu.add_argument("--resume", action="store_true")
    pu.add_argument("--dashboard", action="store_true")
    pu.add_argument("--out", default="")
    pu.add_argument("--dry-run", action="store_true")
    pu.set_defaults(func=cmd_ultimate)

    # 3. stage
    ps = sub.add_parser("stage", parents=[sub_globals], help="Generate ultra-wide parallax stage + props + seam check")
    ps.add_argument("--id", required=True)
    ps.add_argument("--prompt", default="", help="Scene prompt (optional when using non-custom --preset)")
    ps.add_argument("--preset", choices=sorted(WIDE_STAGE_PRESETS.keys()), default="custom")
    ps.add_argument("--world-width", type=int, default=0)
    ps.add_argument("--floor-y", type=int, default=0)
    ps.add_argument("--ambient", default="")
    ps.add_argument("--aspect", default="21:9")
    ps.add_argument("--include-ambient", action="store_true", help="Generate ambient crowd/bystander loop strips (limitless count planned from target concept)")
    ps.add_argument("--crowd-count", default="auto", help="Number of distinct animated crowd groups: 'auto' (limitless, matched to target concept) or integer N")
    ps.add_argument("--skip-target-qa", action="store_true", help="Skip optimistic target concept generation and final discrepancy check")
    ps.add_argument("--include-reactions", action="store_true", help="Generate default background reaction props")
    ps.add_argument("--reaction-props", default="", help="Comma-separated reaction prop names")
    ps.add_argument("--destructibles", default="", help="Comma-separated 3-state destructible prop names (prop1,prop2)")
    ps.add_argument("--max-retries", type=int, default=2)
    ps.add_argument("--resume", action="store_true")
    ps.add_argument("--dashboard", action="store_true")
    ps.add_argument("--out", default="")
    ps.add_argument("--dry-run", action="store_true")
    ps.set_defaults(func=cmd_stage)

    # 4. vfx-pack
    pv = sub.add_parser("vfx-pack", parents=[sub_globals], help="Generate shared global SHARED_VFX_PACK under assets/sfx/vfx/")
    pv.add_argument("--items", default="", help="Comma-separated VFX keys (default: all 10)")
    pv.add_argument("--accent-hint", default="neutral bright white, silver, and pale highlight tones so the engine can dynamically tint to any fighter accent color")
    pv.add_argument("--max-retries", type=int, default=2)
    pv.add_argument("--skip-qa", action="store_true")
    pv.add_argument("--resume", action="store_true")
    pv.add_argument("--dashboard", action="store_true")
    pv.add_argument("--out", default="")
    pv.add_argument("--dry-run", action="store_true")
    pv.set_defaults(func=cmd_vfx_pack)

    # 5. ingest
    pi = sub.add_parser("ingest", parents=[sub_globals], help="Hybrid Flow/Drive raw sheet folder -> WebP + manifest.json + dashboard")
    pi.add_argument("--input", required=True, help="Folder containing raw PNG/WebP sheets")
    pi.add_argument("--id", required=True, help="Target fighter id")
    pi.add_argument("--age", choices=sorted(FIGHTER_AGE_OPTIONS.keys()), default="adult")
    pi.add_argument("--target-height", type=int, default=0)
    pi.add_argument("--flip-map", default="", help="JSON map or comma-separated keys to flip horizontally")
    pi.add_argument("--run-qa", action="store_true", help="Enable optional Gemini Vision QA/repair during ingest")
    pi.add_argument("--max-cell-repairs", type=int, default=2)
    pi.add_argument("--out", default="")
    pi.add_argument("--dry-run", action="store_true")
    pi.set_defaults(func=cmd_ingest)

    # 6. apply-review
    par = sub.add_parser("apply-review", parents=[sub_globals], help="Apply review_overrides.json exported from phone dashboard")
    par.add_argument("--dir", "--out", dest="dir", required=True, help="Fighter/stage/pack output directory")
    par.add_argument("--overrides", required=True, help="Path to review_overrides.json")
    par.add_argument("--no-dashboard", action="store_true", help="Skip rebuilding review_dashboard.html")
    par.add_argument("--dry-run", action="store_true")
    par.set_defaults(func=cmd_apply_review)

    # 7. scaffold
    psc = sub.add_parser("scaffold", parents=[sub_globals], help="Emit copy/paste js/data.js snippet without editing js/data.js")
    psc.add_argument("--kind", choices=("fighter", "stage"), required=True)
    psc.add_argument("--input", required=True, help="Path to manifest.json, stage_layers.json, or directory")
    psc.add_argument("--out", default="", help="Optional output .js snippet file")
    psc.add_argument("--dry-run", action="store_true")
    psc.set_defaults(func=cmd_scaffold)

    # 8. dashboard
    pd = sub.add_parser("dashboard", parents=[sub_globals], help="Regenerate self-contained offline phone HTML review dashboard")
    pd.add_argument("--dir", "--out", dest="dir", required=True, help="Asset output directory")
    pd.add_argument("--title", default="Flow Studio Review")
    pd.add_argument("--job-state", default="", help="Optional explicit job_state.json path")
    pd.add_argument("--out-html", default="", help="Optional output HTML path")
    pd.add_argument("--dry-run", action="store_true")
    pd.set_defaults(func=cmd_dashboard)

    # 9. status
    pst = sub.add_parser("status", parents=[sub_globals], help="Read job_state.json and report progress + calls spent")
    pst.add_argument("--dir", "--out", dest="dir", required=True, help="Job output directory")
    pst.add_argument("--job-state", default="", help="Optional explicit job_state.json path")
    pst.set_defaults(func=cmd_status)

    # 10. postprocess
    pp = sub.add_parser("postprocess", parents=[sub_globals], help="Chroma-key, de-halo, slice, flip, align, pack WebP strip + contactFrame hint")
    pp.add_argument("--input", required=True)
    pp.add_argument("--cols", type=int, default=4)
    pp.add_argument("--rows", type=int, default=3)
    pp.add_argument("--frames", type=int, default=None)
    pp.add_argument("--cell-w", type=int, default=280)
    pp.add_argument("--cell-h", type=int, default=240)
    pp.add_argument("--anchor-x", type=int, default=140)
    pp.add_argument("--baseline-y", type=int, default=224)
    pp.add_argument("--target-height", type=int, default=188)
    pp.add_argument("--chroma", default=CHROMA_HEX)
    pp.add_argument("--no-chroma", action="store_true")
    pp.add_argument("--flip", action="store_true")
    pp.add_argument("--out", required=True)
    pp.add_argument("--dry-run", action="store_true")
    pp.set_defaults(func=cmd_postprocess)

    return p


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    kind = str(getattr(args, "cmd", "fighter"))
    target_id = str(
        getattr(args, "id", "")
        or getattr(args, "dir", "")
        or (Path(args.out).stem if getattr(args, "out", "") else kind)
    )
    try:
        return int(args.func(args))
    except (BudgetExceededError, StudioAPIError, ValueError, FileNotFoundError, json.JSONDecodeError) as exc:
        if getattr(args, "json", False):
            err_status = "budget_stopped" if isinstance(exc, BudgetExceededError) else "error"
            budget_dict = exc.to_dict() if isinstance(exc, BudgetExceededError) else None
            print(json.dumps(format_job_result(
                kind=kind,
                status=err_status,
                target_id=target_id,
                budget=budget_dict,
                errors=[str(exc)],
            ), indent=2, allow_nan=False))
        else:
            print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
