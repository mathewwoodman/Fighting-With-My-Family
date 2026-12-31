"""Automated Vision QA with targeted single-frame repair and sheet-retry escalation.

Prevents burning likeness-tier budget by:
1. Running Gemini Vision QA on the generated sprite sheet.
2. When QA reports 1-2 bad frames (and score >= 45), repairing ONLY those cells
   using prev_frame + next_frame + ref_sprite on the cheaper volume tier, splicing
   them back into the sheet, and re-running QA.
3. Capping single-frame repairs at max_cell_repairs before flagging needs_review.
4. Escalating to a full sheet retry (and likeness model on the final retry) ONLY
   on broad failures (no badFrames, >2 bad frames, or score < 45)."""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple

from PIL import Image

from .catalog import (
    DEFAULT_ART_STYLE,
    build_move_sheet_prompt,
    build_qa_review_prompt,
    build_single_frame_repair_prompt,
)
from .image_ops import detect_sheet_defects, slice_grid, splice_repaired_frame


def _normalize_bad_frames(raw_bad: object, total_frames: int) -> List[int]:
    if not isinstance(raw_bad, (list, tuple)):
        return []
    out: List[int] = []
    seen = set()
    for item in raw_bad:
        try:
            idx = int(str(item).strip())
        except (TypeError, ValueError):
            continue
        if 1 <= idx <= total_frames and idx not in seen:
            seen.add(idx)
            out.append(idx)
    return sorted(out)


def _cell_aspect_ratio(cell_w: int, cell_h: int) -> str:
    ratio = cell_w / max(1, cell_h)
    choices: List[Tuple[float, str]] = [
        (1.0, "1:1"),
        (4 / 3, "4:3"),
        (3 / 4, "3:4"),
        (16 / 9, "16:9"),
        (9 / 16, "9:16"),
    ]
    return min(choices, key=lambda c: abs(c[0] - ratio))[1]


def _run_qa(
    client: object,
    move: Dict[str, object],
    ref_path: Optional[object],
    sheet_img: Image.Image,
    total_frames: int,
    cols: int = 4,
    rows: int = 3,
) -> Dict[str, object]:
    # Hard pure-Pillow defect gate: catches fake grey checkerboards, visible grid lines, & seam-sliced bodies!
    hard_defects = detect_sheet_defects(sheet_img, cols, rows)
    if hard_defects:
        return {
            "score": 25,
            "approved": False,
            "issues": hard_defects,
            "fixInstructions": "Regenerate on ONE completely flat solid #FF00FF magenta background with ZERO visible grid lines, ZERO borders, ZERO checkerboard pattern, and wide empty gaps between every cell.",
            "badFrames": [],
        }

    has_ref = ref_path is not None
    images: List[object] = [ref_path, sheet_img] if has_ref else [sheet_img]
    prompt = build_qa_review_prompt(move, has_ref=has_ref)
    raw = client.generate_json(prompt, images=images)  # type: ignore[attr-defined]
    if not isinstance(raw, dict):
        raw = {}

    try:
        score = max(0, min(100, int(raw.get("score", 0))))
    except (TypeError, ValueError):
        score = 0
    approved = bool(raw.get("approved", score >= 75))
    issues_raw = raw.get("issues") or []
    issues = [str(x).strip() for x in issues_raw if str(x).strip()] if isinstance(issues_raw, list) else []
    fix_instructions = str(raw.get("fixInstructions", "")).strip()
    bad_frames = _normalize_bad_frames(raw.get("badFrames"), total_frames)

    return {
        "score": score,
        "approved": approved,
        "issues": issues,
        "fixInstructions": fix_instructions,
        "badFrames": bad_frames,
    }


def _generate_sheet(
    client: object,
    prompt: str,
    ref_path: Optional[object],
    aspect_ratio: str,
    attempt: int,
    max_retries: int,
) -> Image.Image:
    refs = [ref_path] if ref_path is not None else []
    try:
        return client.generate_image(  # type: ignore[attr-defined]
            prompt,
            reference_images=refs,
            aspect_ratio=aspect_ratio,
            tier="volume",
            attempt=attempt,
            max_retries=max_retries,
        )
    except TypeError:
        # Backward compatibility with legacy GeminiClient.generate_image
        return client.generate_image(  # type: ignore[attr-defined]
            prompt,
            reference_images=refs,
            aspect_ratio=aspect_ratio,
        )


def _generate_repair_cell(
    client: object,
    prompt: str,
    refs: List[object],
    aspect_ratio: str,
) -> Image.Image:
    try:
        return client.generate_image(  # type: ignore[attr-defined]
            prompt,
            reference_images=refs,
            aspect_ratio=aspect_ratio,
            tier="volume",
            attempt=0,
            max_retries=0,
        )
    except TypeError:
        return client.generate_image(  # type: ignore[attr-defined]
            prompt,
            reference_images=refs,
            aspect_ratio=aspect_ratio,
        )


def run_qa_with_repair(
    client: object,
    move: Dict[str, object],
    ref_path: Optional[object],
    raw_sheet: Image.Image,
    grid: Dict[str, object],
    max_sheet_retries: int = 2,
    max_cell_repairs: int = 2,
    target_height: int = 188,
    fighter_name: str = "Fighter",
    age: str = "adult",
    style: str = DEFAULT_ART_STYLE,
    persona: Optional[Dict[str, str]] = None,
) -> Dict[str, object]:
    """Run QA review on raw_sheet with targeted single-frame repair and sheet retry fallback.

    Args:
        client: GeminiClient (or compatible mock) exposing generate_json and generate_image.
        move: Move spec dict from catalog.FIGHTER_MOVES.
        ref_path: Path or PIL.Image of locked reference sprite (or None).
        raw_sheet: Initial generated sprite sheet PIL.Image.
        grid: Dict with cols, rows, totalFrames/aspectRatio from get_grid_for_frame_count.
        max_sheet_retries: Maximum full-sheet regeneration retries on broad failures.
        max_cell_repairs: Hard cap on individual cell repairs before marking needs_review.
        target_height: Target character pixel height (kept for caller consistency/logging).
        fighter_name: Character display name for repair/retry prompts.
        age: Age preset key from catalog.FIGHTER_AGE_OPTIONS.
        style: Art style directive string.

    Returns:
        Dict with keys:
            sheet (PIL.Image.Image), score (int), approved (bool), needs_review (bool),
            issues (list[str]), fixInstructions (str), badFrames (list[int]),
            sheet_attempts (int), repairs_used (int), repaired_frames (list[int]),
            escalated (bool), qa_history (list[dict]), target_height (int).
    """
    cols = int(grid["cols"])
    rows = int(grid["rows"])
    total_frames = int(move.get("frames", grid.get("totalFrames", cols * rows)))
    sheet_aspect = str(grid.get("aspectRatio", "16:9"))
    is_loop = bool(move.get("loop", False))

    current_sheet = raw_sheet.convert("RGBA")
    cell_w = max(1, current_sheet.width // max(1, cols))
    cell_h = max(1, current_sheet.height // max(1, rows))
    cell_aspect = _cell_aspect_ratio(cell_w, cell_h)

    sheet_attempt = 0
    repairs_used = 0
    repaired_frames: List[int] = []
    escalated = False
    needs_review = False
    qa_history: List[Dict[str, object]] = []

    qa = _run_qa(client, move, ref_path, current_sheet, total_frames, cols=cols, rows=rows)
    qa_history.append({"kind": "sheet", "attempt": sheet_attempt, **qa})

    best_sheet = current_sheet
    best_qa = qa

    while not qa["approved"]:
        score = int(qa["score"])
        bad_frames = list(qa["badFrames"])  # type: ignore[arg-type]
        fix_text = str(qa["fixInstructions"] or "; ".join(qa["issues"]))  # type: ignore[arg-type]

        can_single_repair = (1 <= len(bad_frames) <= 2) and (score >= 45)
        if can_single_repair:
            remaining_budget = max_cell_repairs - repairs_used
            if remaining_budget <= 0:
                needs_review = True
                break

            to_repair = bad_frames[:remaining_budget]
            sliced = slice_grid(current_sheet, cols, rows, total_frames)
            for idx_1based in to_repair:
                i = idx_1based - 1
                has_prev = (i > 0) or (is_loop and len(sliced) > 1)
                has_next = (i + 1 < len(sliced)) or (is_loop and len(sliced) > 1)
                repair_refs: List[object] = []
                if ref_path is not None:
                    repair_refs.append(ref_path)
                if has_prev:
                    prev_img = sliced[i - 1] if i > 0 else sliced[-1]
                    repair_refs.append(prev_img)
                if has_next:
                    next_img = sliced[i + 1] if (i + 1) < len(sliced) else sliced[0]
                    repair_refs.append(next_img)

                repair_prompt = build_single_frame_repair_prompt(
                    fighter_name,
                    move,
                    idx_1based,
                    total_frames=total_frames,
                    age=age,
                    style=style,
                    fix_instructions=fix_text,
                    has_prev=has_prev,
                    has_next=has_next,
                )
                repaired_cell = _generate_repair_cell(client, repair_prompt, repair_refs, cell_aspect)
                current_sheet = splice_repaired_frame(current_sheet, idx_1based, repaired_cell, cols, rows)
                repairs_used += 1
                repaired_frames.append(idx_1based)

            qa = _run_qa(client, move, ref_path, current_sheet, total_frames, cols=cols, rows=rows)
            qa_history.append({"kind": "repair", "repaired": list(to_repair), **qa})
            if qa["approved"] or int(qa["score"]) >= int(best_qa["score"]):
                best_sheet = current_sheet
                best_qa = qa
            if qa["approved"]:
                break
            if repairs_used >= max_cell_repairs and (1 <= len(qa["badFrames"]) <= 2) and int(qa["score"]) >= 45:  # type: ignore[arg-type]
                needs_review = True
                break
            continue

        # Broad failure (no badFrames, >2 bad frames, or score < 45): full sheet retry
        if sheet_attempt >= max_sheet_retries:
            needs_review = True
            break

        sheet_attempt += 1
        if max_sheet_retries >= 1 and sheet_attempt >= max_sheet_retries:
            escalated = True
        retry_prompt = build_move_sheet_prompt(fighter_name, move, age, style, fix_instructions=fix_text, persona=persona)
        current_sheet = _generate_sheet(client, retry_prompt, ref_path, sheet_aspect, sheet_attempt, max_sheet_retries)
        qa = _run_qa(client, move, ref_path, current_sheet, total_frames, cols=cols, rows=rows)
        qa_history.append({"kind": "sheet_retry", "attempt": sheet_attempt, "escalated": escalated, **qa})
        if qa["approved"] or int(qa["score"]) >= int(best_qa["score"]):
            best_sheet = current_sheet
            best_qa = qa

    if not best_qa["approved"]:
        needs_review = True

    return {
        "sheet": best_sheet,
        "score": int(best_qa["score"]),
        "approved": bool(best_qa["approved"]),
        "needs_review": needs_review,
        "issues": list(best_qa["issues"]),  # type: ignore[arg-type]
        "fixInstructions": str(best_qa["fixInstructions"]),
        "badFrames": list(best_qa["badFrames"]),  # type: ignore[arg-type]
        "sheet_attempts": sheet_attempt + 1,
        "repairs_used": repairs_used,
        "repaired_frames": repaired_frames,
        "escalated": escalated,
        "qa_history": qa_history,
        "target_height": target_height,
    }


def plan_stage_crowds(
    client: object,
    target_concept_img: object,
    scene_prompt: str,
    world_width: int = 2240,
    floor_y: int = 660,
    requested_count: str = "auto",
) -> List[Dict[str, object]]:
    """Plan an unrestricted dynamic list of distinct crowd groups from target_concept_img."""
    from .catalog import build_stage_crowd_plan_prompt

    prompt = build_stage_crowd_plan_prompt(
        scene_prompt,
        world_width=world_width,
        floor_y=floor_y,
        requested_count=requested_count,
    )
    raw = client.generate_json(prompt, images=[target_concept_img])  # type: ignore[attr-defined]
    groups = raw.get("crowd_groups") if isinstance(raw, dict) else None
    if not isinstance(groups, list):
        return []
    out: List[Dict[str, object]] = []
    seen_ids = set()
    for i, g in enumerate(groups):
        if not isinstance(g, dict):
            continue
        gid = str(g.get("id") or f"crowd_{i + 1}").strip().lower().replace(" ", "_")
        if gid in seen_ids:
            gid = f"{gid}_{i + 1}"
        seen_ids.add(gid)
        out.append({
            "id": gid,
            "label": str(g.get("label") or gid),
            "activity": str(g.get("activity") or "").strip(),
            "reaction": str(g.get("reaction") or "").strip(),
            "description": str(g.get("description") or "").strip(),
            "xPct": float(g.get("xPct", (i + 1) / (len(groups) + 1))),
            "footYPct": float(g.get("footYPct", 0.72)),
            "adultHeightPx": int(g.get("adultHeightPx", 250)),
            "frames": max(1, int(g.get("frames", 12))),
            "role": str(g.get("role") or "living_world_activity"),
            "distinctFrom": list(g.get("distinctFrom") or []),
        })
    return out


def propose_stage_activities(
    client: object,
    scene_prompt: str,
    count: int = 6,
) -> List[Dict[str, str]]:
    """Propose Street Fighter-style background activities and comedy reactions before generating images."""
    from .catalog import build_stage_ideas_prompt

    raw = client.generate_json(build_stage_ideas_prompt(scene_prompt, count=count))  # type: ignore[attr-defined]
    ideas = raw.get("ideas") if isinstance(raw, dict) else None
    if not isinstance(ideas, list):
        return []
    out: List[Dict[str, str]] = []
    for i, item in enumerate(ideas):
        if not isinstance(item, dict):
            continue
        out.append({
            "id": str(item.get("id") or f"idea_{i + 1}").strip().lower().replace(" ", "_"),
            "title": str(item.get("title") or f"Idea {i + 1}").strip(),
            "activity": str(item.get("activity") or "").strip(),
            "reaction": str(item.get("reaction") or "").strip(),
        })
    return out


def compare_stage_to_target(
    client: object,
    target_concept_img: object,
    final_composite_img: object,
    scene_prompt: str,
) -> Dict[str, object]:
    """Compare assembled stage composite against target_concept_img for major discrepancies."""
    from .catalog import build_stage_compare_prompt

    prompt = build_stage_compare_prompt(scene_prompt)
    raw = client.generate_json(prompt, images=[target_concept_img, final_composite_img])  # type: ignore[attr-defined]
    if not isinstance(raw, dict):
        return {"pass": False, "score": 0, "summary": "Invalid QA response", "discrepancies": []}
    try:
        score = max(0, min(100, int(raw.get("score", 0))))
    except (TypeError, ValueError):
        score = 0
    disc_raw = raw.get("discrepancies")
    discrepancies: List[Dict[str, str]] = []
    if isinstance(disc_raw, list):
        for item in disc_raw:
            if not isinstance(item, dict):
                continue
            discrepancies.append({
                "severity": str(item.get("severity", "major")),
                "area": str(item.get("area", "general")),
                "issue": str(item.get("issue", "")),
                "fix": str(item.get("fix", "")),
            })
    has_major = any(d["severity"].lower() in ("major", "critical", "high") for d in discrepancies)
    passed = bool(raw.get("pass", (score >= 78 and not has_major)))
    return {
        "pass": passed,
        "score": score,
        "summary": str(raw.get("summary", "")).strip(),
        "discrepancies": discrepancies,
    }

