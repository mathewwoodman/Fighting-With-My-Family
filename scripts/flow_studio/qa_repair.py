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
from .image_ops import slice_grid, splice_repaired_frame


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
) -> Dict[str, object]:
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

    qa = _run_qa(client, move, ref_path, current_sheet, total_frames)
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

            qa = _run_qa(client, move, ref_path, current_sheet, total_frames)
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
        retry_prompt = build_move_sheet_prompt(fighter_name, move, age, style, fix_instructions=fix_text)
        current_sheet = _generate_sheet(client, retry_prompt, ref_path, sheet_aspect, sheet_attempt, max_sheet_retries)
        qa = _run_qa(client, move, ref_path, current_sheet, total_frames)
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
