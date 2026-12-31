"""Hybrid Google Flow / Google Drive raw sheet ingestor and phone-review override applier.

Allows downloading raw PNG/WebP sprite sheets exported from Google Flow or stored in
Google Drive (no local PC studio required), fuzzy-matching filenames onto FIGHTER_MOVES
manifest keys, running chroma-key + 2px halo cleanup + slicing + alignment + contact/hitbox
estimation + WebP export + manifest.json update + optional Gemini QA/repair + regenerating
the self-contained mobile HTML review dashboard.
"""

from __future__ import annotations

import difflib
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PIL import Image, ImageOps

from .catalog import (
    CHROMA_HEX,
    FIGHTER_AGE_OPTIONS,
    FIGHTER_MOVES,
    get_cell_spec_for_move,
    get_grid_for_frame_count,
    is_airborne_move,
)
from .dashboard import build_review_dashboard
from .image_ops import (
    align_and_pack_strip,
    apply_flip_to_strip,
    chroma_key_image,
    clean_magenta_halo,
    compute_locked_scale_from_frames,
    estimate_contact_and_hitbox,
    make_portrait,
    save_webp,
    slice_grid,
    update_manifest,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
IMAGE_EXTS = {".png", ".webp"}

_EXPLICIT_GRID_RE = re.compile(r"(?:^|[_\-\s])(\d{1,2})\s*[xX]\s*(\d{1,2})(?:$|[_\-\s])")
_EXPLICIT_FRAMES_RE = re.compile(r"(?:^|[_\-\s])(\d{1,2})\s*f(?:rames?)?(?:$|[_\-\s])", re.IGNORECASE)
_LEADING_INDEX_RE = re.compile(r"^\d{1,3}[_\-\s\.]+")
_TRAILING_VERSION_RE = re.compile(r"[_\-\s]+(?:v\d+|copy|final|sheet|raw|fixed)$", re.IGNORECASE)

_SPECIAL_ALIASES: Dict[str, str] = {
    "portrait": "portrait",
    "headshot": "portrait",
    "avatar": "portrait",
    "bust": "portrait",
    "selectportrait": "portrait",
    "cutin": "cutIn",
    "heavycutin": "cutIn",
    "supercutin": "cutIn",
    "refsprite": "_ref_sprite",
    "referencesprite": "_ref_sprite",
    "reference": "_ref_sprite",
    "ref": "_ref_sprite",
}

_VN_EXPRESSIONS = ("neutral", "smirk", "angry", "hurt", "shocked", "victory")

_MOVE_ALIASES: Dict[str, str] = {
    "idlebreathing": "idle",
    "standingidle": "idle",
    "combatidle": "idle",
    "readystance": "idle",
    "idle": "idle",
    "selectscreenidle": "selectIdle",
    "charselectidle": "selectIdle",
    "selectidle": "selectIdle",
    "selectscreenconfirmed": "selectConfirm",
    "selectconfirmed": "selectConfirm",
    "selectconfirm": "selectConfirm",
    "selected": "selectConfirm",
    "matchintro": "intro",
    "matchintroentrance": "intro",
    "entrance": "intro",
    "intro": "intro",
    "walkforward": "walkForward",
    "walkfwd": "walkForward",
    "walkingforward": "walkForward",
    "walkback": "walkBack",
    "walkbackward": "walkBack",
    "walkbackwards": "walkBack",
    "walkingback": "walkBack",
    "standingjump": "jump",
    "verticaljump": "jump",
    "jump": "jump",
    "duck": "crouch",
    "duckcrouch": "crouch",
    "crouching": "crouch",
    "crouch": "crouch",
    "flipforward": "flipForward",
    "flipfwd": "flipForward",
    "frontflip": "flipForward",
    "flipjumpforward": "flipForward",
    "flipback": "flipBack",
    "backflip": "flipBack",
    "flipjumpback": "flipBack",
    "flipjumpbackwards": "flipBack",
    "standingpunch": "lightPunch",
    "lightpunch": "lightPunch",
    "punch": "lightPunch",
    "jab": "lightPunch",
    "lightjab": "lightPunch",
    "heavystandingpunch": "heavyPunch",
    "heavypunch": "heavyPunch",
    "powerpunch": "heavyPunch",
    "strongpunch": "heavyPunch",
    "standingkick": "lightKick",
    "lightkick": "lightKick",
    "kick": "lightKick",
    "roundhouse": "lightKick",
    "heavystandingkick": "heavyKick",
    "heavykick": "heavyKick",
    "powerkick": "heavyKick",
    "strongkick": "heavyKick",
    "crouchingpunch": "crouchPunch",
    "crouchpunch": "crouchPunch",
    "lowpunch": "crouchPunch",
    "crouchjab": "crouchPunch",
    "crouchingkick": "crouchKick",
    "crouchkick": "crouchKick",
    "lowkick": "crouchKick",
    "sweep": "crouchKick",
    "airpunch": "airPunch",
    "jumpingpunch": "airPunch",
    "aerialpunch": "airPunch",
    "frontflipforwardkick": "airKickForward",
    "airkickforward": "airKickForward",
    "airkickfwd": "airKickForward",
    "divekick": "airKickForward",
    "axekick": "airKickForward",
    "backwardsflipkick": "airKickBack",
    "backwardflipkick": "airKickBack",
    "backflipkick": "airKickBack",
    "airkickback": "airKickBack",
    "flashkick": "airKickBack",
    "standingblock": "block",
    "highblock": "block",
    "guard": "block",
    "block": "block",
    "crouchingblock": "crouchBlock",
    "crouchblock": "crouchBlock",
    "lowblock": "crouchBlock",
    "lowguard": "crouchBlock",
    "airblock": "airBlock",
    "aerialblock": "airBlock",
    "hitreactionstanding": "hitStand",
    "hitstanding": "hitStand",
    "hitstand": "hitStand",
    "hurtstanding": "hitStand",
    "hurtstand": "hitStand",
    "hurt": "hitStand",
    "hitreactioncrouching": "hitCrouch",
    "hitcrouching": "hitCrouch",
    "hitcrouch": "hitCrouch",
    "hurtcrouch": "hitCrouch",
    "hitreactionairfrontflip": "hitAirFront",
    "hitairfront": "hitAirFront",
    "hitairfwd": "hitAirFront",
    "hitreactionairbackflip": "hitAirBack",
    "hitairback": "hitAirBack",
    "hitreactionairstandingjump": "hitAir",
    "hitair": "hitAir",
    "hurtair": "hitAir",
    "fallingtoground": "knockdown",
    "falling": "knockdown",
    "knockdown": "knockdown",
    "koanimation": "ko",
    "knockout": "ko",
    "defeat": "ko",
    "ko": "ko",
    "celebrationvictory": "victory",
    "celebration": "victory",
    "victorypose": "victory",
    "victory": "victory",
    "winpose": "victory",
    "dashforward": "dashForward",
    "dashfwd": "dashForward",
    "sprint": "dashForward",
    "backdash": "dashBack",
    "dashback": "dashBack",
    "standingdodge": "spotDodge",
    "spotdodge": "spotDodge",
    "sidestep": "spotDodge",
    "rollingdodge": "rollDodge",
    "rolldodge": "rollDodge",
    "dodgeroll": "rollDodge",
    "airdodge": "airDodge",
    "throwgrab": "throw",
    "throw": "throw",
    "grab": "throw",
    "grapple": "throw",
    "suplex": "throw",
    "getupwakeuproll": "wakeup",
    "wakeuproll": "wakeup",
    "wakeup": "wakeup",
    "getup": "wakeup",
    "wakeupattack": "wakeupAttack",
    "getupattack": "wakeupAttack",
    "getupkick": "wakeupAttack",
    "guardbreakdizzystun": "guardBreak",
    "guardbreak": "guardBreak",
    "dizzystun": "guardBreak",
    "dizzy": "guardBreak",
    "specialmoveneutral": "special1",
    "specialneutral": "special1",
    "neutralspecial": "special1",
    "special1": "special1",
    "specialmoveside": "special2",
    "specialside": "special2",
    "sidespecial": "special2",
    "fwdspecial": "special2",
    "special2": "special2",
    "special2part2": "special2_part2",
    "specialmoveup": "specialUp",
    "specialup": "specialUp",
    "upspecial": "specialUp",
    "specialmovedown": "specialDown",
    "specialdown": "specialDown",
    "downspecial": "specialDown",
    "chargedattackneutral": "chargeNeutral",
    "chargedneutral": "chargeNeutral",
    "chargeneutral": "chargeNeutral",
    "chargedattackside": "chargeFwd",
    "chargedside": "chargeFwd",
    "chargedfwd": "chargeFwd",
    "chargefwd": "chargeFwd",
    "chargedattackup": "chargeUp",
    "chargedup": "chargeUp",
    "chargeup": "chargeUp",
    "chargedattackdown": "chargeDown",
    "chargeddown": "chargeDown",
    "chargedown": "chargeDown",
    "flyingspiral": "flyingSpiral",
    "launchspiral": "flyingSpiral",
    "spiral": "flyingSpiral",
    "parry": "parry",
    "standingparry": "parry",
    "highparry": "parry",
    "perfectblock": "parry",
    "parrylow": "parryLow",
    "lowparry": "parryLow",
    "crouchparry": "parryLow",
    "pushblock": "pushblock",
    "burst": "burst",
    "combobreaker": "burst",
    "taunt": "taunt",
    "emote": "taunt",
    "run": "run",
    "running": "run",
    "land": "land",
    "landing": "land",
    "turnaround": "turnAround",
    "otgstomp": "otgStomp",
    "groundstomp": "otgStomp",
    "stomp": "otgStomp",
}


def _norm_compact(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def _tokenize(text: str) -> List[str]:
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    return [t for t in re.split(r"[^a-z0-9]+", spaced.lower()) if t]


def _extract_grid_and_clean_stem(stem: str) -> Tuple[str, Optional[Tuple[int, int]], Optional[int]]:
    """Strip numeric prefixes, explicit grid tags (e.g. 4x3), and trailing version tags."""
    work = stem.strip()
    grid: Optional[Tuple[int, int]] = None
    frame_hint: Optional[int] = None

    mg = _EXPLICIT_GRID_RE.search(work)
    if mg:
        c, r = int(mg.group(1)), int(mg.group(2))
        if 1 <= c <= 12 and 1 <= r <= 12:
            grid = (c, r)
        work = work[: mg.start()] + "_" + work[mg.end() :]

    mf = _EXPLICIT_FRAMES_RE.search(work)
    if mf:
        fn = int(mf.group(1))
        if 1 <= fn <= 64:
            frame_hint = fn
        work = work[: mf.start()] + "_" + work[mf.end() :]

    work = _LEADING_INDEX_RE.sub("", work)
    # Strip trailing qualifiers like _raw, _sheet, _v2
    for _ in range(2):
        new_work = _TRAILING_VERSION_RE.sub("", work)
        if new_work == work:
            break
        work = new_work
    work = re.sub(r"[_\-\s]+", "_", work).strip("_- ")
    return work or stem, grid, frame_hint


def _build_move_lookup() -> Tuple[Dict[str, Dict[str, object]], Dict[str, str], List[Tuple[str, str, set[str]]]]:
    by_key: Dict[str, Dict[str, object]] = {}
    exact_map: Dict[str, str] = {}
    fuzzy_candidates: List[Tuple[str, str, set[str]]] = []

    for mv in FIGHTER_MOVES:
        key = str(mv["key"])
        title = str(mv.get("title", key))
        by_key[key] = mv
        kn = _norm_compact(key)
        tn = _norm_compact(title)
        exact_map[kn] = key
        exact_map[tn] = key
        toks = set(_tokenize(key)) | set(_tokenize(title))
        fuzzy_candidates.append((key, tn, toks))
        fuzzy_candidates.append((key, kn, toks))

    for alias, target in _MOVE_ALIASES.items():
        if target in by_key:
            exact_map[alias] = target
    return by_key, exact_map, fuzzy_candidates


def match_sheet_filename(
    filename: str,
    by_key: Dict[str, Dict[str, object]],
    exact_map: Dict[str, str],
    fuzzy_candidates: List[Tuple[str, str, set[str]]],
) -> Tuple[Optional[str], float, Optional[Tuple[int, int]], Optional[int], str]:
    """Match a raw filename onto a FIGHTER_MOVES key (or portrait/cutIn/_ref_sprite/vn:<expr>).

    Returns (matched_key_or_None, confidence, explicit_grid, frame_hint, reason).
    """
    stem = Path(filename).stem
    cleaned, grid, frame_hint = _extract_grid_and_clean_stem(stem)
    compact = _norm_compact(cleaned)
    raw_compact = _norm_compact(stem)

    # Check VN portrait expressions (e.g. vn_neutral, vn-smirk, portrait_angry)
    for expr in _VN_EXPRESSIONS:
        if compact in (f"vn{expr}", f"vnportrait{expr}", f"portrait{expr}", f"bust{expr}"):
            return f"vn:{expr}", 1.0, grid, frame_hint, "exact-vn"

    # Check special fighter stills
    if compact in _SPECIAL_ALIASES:
        return _SPECIAL_ALIASES[compact], 1.0, grid, frame_hint, "exact-special"
    if raw_compact in _SPECIAL_ALIASES:
        return _SPECIAL_ALIASES[raw_compact], 1.0, grid, frame_hint, "exact-special"

    # Exact key / title / alias match
    if compact in exact_map:
        return exact_map[compact], 1.0, grid, frame_hint, "exact"
    if raw_compact in exact_map:
        return exact_map[raw_compact], 0.99, grid, frame_hint, "exact-raw"

    # Conservative fuzzy scoring (token Jaccard + SequenceMatcher)
    tokens = set(_tokenize(cleaned))
    best_by_key: Dict[str, float] = {}
    for key, cand_compact, cand_tokens in fuzzy_candidates:
        seq = difflib.SequenceMatcher(None, compact, cand_compact).ratio()
        if tokens and cand_tokens:
            inter = len(tokens & cand_tokens)
            union = len(tokens | cand_tokens)
            jacc = inter / max(1, union)
            score = 0.55 * seq + 0.45 * jacc
        else:
            score = seq
        if score > best_by_key.get(key, 0.0):
            best_by_key[key] = score

    ranked = sorted(best_by_key.items(), key=lambda kv: kv[1], reverse=True)
    if not ranked:
        return None, 0.0, grid, frame_hint, "no candidates"
    best_key, best_score = ranked[0]
    second_score = ranked[1][1] if len(ranked) > 1 else 0.0
    if best_score >= 0.78 and (best_score - second_score >= 0.08 or best_score >= 0.90):
        return best_key, round(best_score, 3), grid, frame_hint, "fuzzy"
    top_hint = ", ".join(f"{k}({s:.2f})" for k, s in ranked[:3])
    return None, round(best_score, 3), grid, frame_hint, f"low confidence or ambiguous [{top_hint}]"


def _infer_grid(
    img_size: Tuple[int, int],
    default_frames: int,
    explicit_grid: Optional[Tuple[int, int]],
    frame_hint: Optional[int],
) -> Tuple[int, int, int]:
    """Return (cols, rows, total_frames) from filename tag or image aspect ratio."""
    if explicit_grid:
        cols, rows = explicit_grid
        total = min(frame_hint, cols * rows) if frame_hint else cols * rows
        return cols, rows, total

    frames_n = frame_hint or default_frames
    w, h = img_size
    ratio = w / max(1, h)

    if frames_n == 12:
        if ratio >= 2.6:
            return 6, 2, 12
        if ratio < 0.8:
            return 3, 4, 12
        return 4, 3, 12
    if frames_n == 4 and ratio >= 2.6:
        return 4, 1, 4
    if frames_n == 4 and 0.8 <= ratio <= 1.25:
        return 2, 2, 4

    g = get_grid_for_frame_count(frames_n)
    return int(g["cols"]), int(g["rows"]), int(frames_n)


def _corners_are_transparent(img: Image.Image) -> bool:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w == 0 or h == 0:
        return False
    pts = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
    return all(rgba.getpixel(pt)[3] < 16 for pt in pts)


def _atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _update_manifest_field(fighter_dir: Path, fighter_id: str, target_height: int, **fields: object) -> Path:
    manifest_path = fighter_dir / "manifest.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        manifest = {
            "id": fighter_id,
            "portrait": f"assets/fighters/{fighter_id}/portrait.png",
            "targetHeight": target_height,
            "cellWidth": 280,
            "cellHeight": 240,
            "anchorX": 140,
            "baselineY": 224,
            "animations": {},
        }
    for k, v in fields.items():
        if k == "vnPortraits" and isinstance(v, dict):
            existing = manifest.setdefault("vnPortraits", {})
            if isinstance(existing, dict):
                existing.update(v)
        else:
            manifest[k] = v
    _atomic_write_json(manifest_path, manifest)
    return manifest_path


def _call_update_manifest_compat(
    fighter_dir: Path,
    fighter_id: str,
    target_height: int,
    anim_key: str,
    webp_rel_src: str,
    frames: int,
    fps: int,
    loop: bool,
    scale_applied: float,
    contact_frame: Optional[int] = None,
    hitbox_hint: Optional[dict] = None,
    tier: str = "volume",
    qa_score: Optional[int] = None,
) -> Path:
    try:
        return update_manifest(
            fighter_dir,
            fighter_id,
            target_height,
            anim_key,
            webp_rel_src,
            frames,
            fps,
            loop,
            scale_applied,
            contact_frame=contact_frame,
            hitbox_hint=hitbox_hint,
            tier=tier,
            qa_score=qa_score,
        )
    except TypeError:
        mp = update_manifest(
            fighter_dir,
            fighter_id,
            target_height,
            anim_key,
            webp_rel_src,
            frames,
            fps,
            loop,
            scale_applied,
        )
        # Preserve extra metadata even against legacy update_manifest signature
        manifest = json.loads(mp.read_text(encoding="utf-8"))
        anim = manifest.get("animations", {}).get(anim_key)
        if isinstance(anim, dict):
            if contact_frame is not None:
                anim["contactFrame"] = contact_frame
            if hitbox_hint is not None:
                anim["hitboxHint"] = hitbox_hint
            if tier:
                anim["tier"] = tier
            if qa_score is not None:
                anim["qaScore"] = qa_score
            _atomic_write_json(mp, manifest)
        return mp


def ingest_raw_sheets(
    input_dir: str | Path,
    fighter_id: str,
    out_dir: str | Path | None = None,
    age: str = "adult",
    target_height: int = 0,
    flip_map: Dict[str, bool] | None = None,
    client: object | None = None,
    skip_qa: bool = True,
    max_cell_repairs: int = 2,
    dry_run: bool = False,
) -> dict:
    """Ingest raw PNG/WebP sprite sheets exported from Google Flow or Google Drive.

    Matches filenames onto FIGHTER_MOVES keys (reporting unmatched files explicitly),
    runs chroma-key + 2px edge-only halo cleanup, slices uniform grids (auto-inferring
    cols x rows), optionally flips horizontally, aligns feet to baseline, computes
    contactFrame + hitbox hints, writes WebP strips + manifest.json, optionally runs
    Gemini QA/repair when ``client`` is passed and ``not skip_qa``, and regenerates
    ``review_dashboard.html``.
    """
    in_path = Path(input_dir)
    dest_dir = Path(out_dir) if out_dir else REPO_ROOT / "assets" / "fighters" / fighter_id
    age_info = FIGHTER_AGE_OPTIONS.get(age, FIGHTER_AGE_OPTIONS["adult"])
    target_h = int(target_height) if target_height else int(age_info["targetHeight"])
    flips = flip_map or {}

    if not in_path.exists():
        raise FileNotFoundError(f"Input directory does not exist: {in_path}")

    by_key, exact_map, fuzzy_candidates = _build_move_lookup()
    files = sorted(
        p
        for p in in_path.iterdir()
        if p.is_file() and p.suffix.lower() in IMAGE_EXTS and not p.name.startswith(".")
    )

    matched: List[dict] = []
    unmatched: List[dict] = []
    processed: List[dict] = []
    errors: List[dict] = []
    manifest_path: Optional[Path] = None
    dashboard_path: Optional[Path] = None

    if not dry_run:
        dest_dir.mkdir(parents=True, exist_ok=True)

    for src_file in files:
        key, conf, explicit_grid, frame_hint, reason = match_sheet_filename(
            src_file.name, by_key, exact_map, fuzzy_candidates
        )
        if not key:
            unmatched.append({"file": src_file.name, "bestScore": conf, "reason": reason})
            continue

        with Image.open(src_file) as opened:
            raw_img = opened.convert("RGBA")
            w, h = raw_img.size

        flip_x = bool(flips.get(key) or flips.get(src_file.name) or flips.get(src_file.stem))
        is_special_still = key in ("portrait", "cutIn", "_ref_sprite") or key.startswith("vn:")

        if is_special_still:
            match_entry = {
                "file": src_file.name,
                "targetKey": key,
                "kind": "still",
                "confidence": conf,
                "reason": reason,
                "flipX": flip_x,
            }
            matched.append(match_entry)
            if dry_run:
                continue
            try:
                work = raw_img if _corners_are_transparent(raw_img) else clean_magenta_halo(chroma_key_image(raw_img, CHROMA_HEX))
                if flip_x:
                    work = ImageOps.mirror(work)
                if key == "portrait":
                    portrait_img = make_portrait(work, size=256)
                    out_file = dest_dir / "portrait.png"
                    portrait_img.save(out_file, format="PNG")
                    manifest_path = _update_manifest_field(
                        dest_dir, fighter_id, target_h, portrait=f"assets/fighters/{fighter_id}/portrait.png"
                    )
                elif key == "_ref_sprite":
                    out_file = dest_dir / "_ref_sprite.png"
                    work.save(out_file, format="PNG")
                elif key == "cutIn":
                    out_file = dest_dir / "cutIn.webp"
                    save_webp(work, out_file)
                    manifest_path = _update_manifest_field(
                        dest_dir, fighter_id, target_h, cutIn=f"assets/fighters/{fighter_id}/cutIn.webp"
                    )
                else:
                    expr = key.split(":", 1)[1]
                    vn_img = make_portrait(work, size=256)
                    out_file = dest_dir / "vn" / f"{expr}.webp"
                    save_webp(vn_img, out_file)
                    manifest_path = _update_manifest_field(
                        dest_dir,
                        fighter_id,
                        target_h,
                        vnPortraits={expr: f"assets/fighters/{fighter_id}/vn/{expr}.webp"},
                    )
                processed.append({"file": src_file.name, "key": key, "output": str(out_file)})
            except Exception as exc:
                errors.append({"file": src_file.name, "key": key, "error": str(exc)})
            continue

        move = by_key[key]
        cols, rows, frames_n = _infer_grid((w, h), int(move["frames"]), explicit_grid, frame_hint)
        match_entry = {
            "file": src_file.name,
            "targetKey": key,
            "kind": "animation",
            "cols": cols,
            "rows": rows,
            "frames": frames_n,
            "confidence": conf,
            "reason": reason,
            "flipX": flip_x,
        }
        matched.append(match_entry)
        if dry_run:
            continue

        try:
            qa_score: Optional[int] = None
            needs_review = False
            qa_issues: List[str] = []
            sheet_img = raw_img

            if client is not None and not skip_qa:
                from .qa_repair import run_qa_with_repair

                ref_candidate = dest_dir / "_ref_sprite.png"
                ref_path = ref_candidate if ref_candidate.exists() else src_file
                qa_res = run_qa_with_repair(
                    client,
                    move,
                    ref_path,
                    raw_img,
                    {"cols": cols, "rows": rows, "totalFrames": frames_n, "aspectRatio": "16:9"},
                    max_sheet_retries=0,
                    max_cell_repairs=max_cell_repairs,
                    target_height=target_h,
                )
                sheet_img = qa_res.get("sheet", qa_res.get("image", raw_img))
                qa_score = qa_res.get("score")
                needs_review = bool(qa_res.get("needs_review", not qa_res.get("approved", True)))
                qa_issues = list(qa_res.get("issues") or [])

            if _corners_are_transparent(sheet_img):
                cleaned = sheet_img.convert("RGBA")
            else:
                cleaned = clean_magenta_halo(chroma_key_image(sheet_img, CHROMA_HEX))

            sliced = slice_grid(cleaned, cols, rows, frames_n)
            locked_scale: Optional[float] = None
            idle_cell_h: Optional[int] = None
            existing_mp = dest_dir / "manifest.json"
            if existing_mp.exists():
                try:
                    _em = json.loads(existing_mp.read_text(encoding="utf-8"))
                    if _em.get("lockedScale"):
                        locked_scale = float(_em["lockedScale"])
                    if _em.get("idleCellHeight"):
                        idle_cell_h = int(_em["idleCellHeight"])
                except Exception:
                    pass
            if key == "idle":
                locked_scale, _iw, idle_cell_h = compute_locked_scale_from_frames(sliced, target_height=target_h)
                _update_manifest_field(
                    dest_dir,
                    fighter_id,
                    target_h,
                    lockedScale=locked_scale,
                    idleCellHeight=idle_cell_h,
                    expectedBodyHeight=target_h,
                )
            cell = get_cell_spec_for_move(key)
            strip, scale = align_and_pack_strip(
                sliced,
                cell_w=cell["cell_w"],
                cell_h=cell["cell_h"],
                anchor_x=cell["anchor_x"],
                baseline_y=cell["baseline_y"],
                target_height=target_h,
                flip_x=flip_x,
                fixed_scale=locked_scale,
                src_cell_height=idle_cell_h,
                preserve_vertical=is_airborne_move(key),
            )
            aligned_frames = slice_grid(strip, frames_n, 1, frames_n)
            hint = estimate_contact_and_hitbox(
                aligned_frames,
                cell_w=cell["cell_w"],
                cell_h=cell["cell_h"],
                anchor_x=cell["anchor_x"],
                baseline_y=cell["baseline_y"],
                target_height=target_h,
            )
            contact_frame = hint.get("contactFrame") if isinstance(hint, dict) else None
            hitbox_hint = hint.get("hitbox") if isinstance(hint, dict) and "hitbox" in hint else hint

            out_webp = dest_dir / f"{key}.webp"
            save_webp(strip, out_webp)
            rel_src = f"assets/fighters/{fighter_id}/{key}.webp"
            manifest_path = _call_update_manifest_compat(
                dest_dir,
                fighter_id,
                target_h,
                key,
                rel_src,
                frames_n,
                int(move["fps"]),
                bool(move["loop"]),
                scale,
                contact_frame=contact_frame,
                hitbox_hint=hitbox_hint,
                tier=str(move.get("tier", "volume")),
                qa_score=qa_score,
            )
            mdata = json.loads(manifest_path.read_text(encoding="utf-8"))
            if key in mdata.get("animations", {}):
                mdata["animations"][key].update({
                    "cellWidth": cell["cell_w"],
                    "cellHeight": cell["cell_h"],
                    "anchorX": cell["anchor_x"],
                    "baselineY": cell["baseline_y"],
                })
                if needs_review or qa_issues:
                    mdata["animations"][key]["needsReview"] = needs_review
                    if qa_issues:
                        mdata["animations"][key]["issues"] = qa_issues
                _atomic_write_json(manifest_path, mdata)

            processed.append(
                {
                    "file": src_file.name,
                    "key": key,
                    "output": str(out_webp),
                    "grid": f"{cols}x{rows}",
                    "frames": frames_n,
                    "scale": scale,
                    "flipX": flip_x,
                    "contactFrame": contact_frame,
                    "qaScore": qa_score,
                    "needsReview": needs_review,
                }
            )
        except Exception as exc:
            errors.append({"file": src_file.name, "key": key, "error": str(exc)})

    if not dry_run and (processed or (dest_dir / "manifest.json").exists()):
        dashboard_path = build_review_dashboard(dest_dir, title=f"{fighter_id} Flow Review")

    return {
        "fighterId": fighter_id,
        "inputDir": str(in_path),
        "outDir": str(dest_dir),
        "age": age,
        "targetHeight": target_h,
        "dryRun": dry_run,
        "matchedCount": len(matched),
        "processedCount": len(processed),
        "unmatchedCount": len(unmatched),
        "errorCount": len(errors),
        "matched": matched,
        "processed": processed,
        "unmatched": unmatched,
        "errors": errors,
        "manifestPath": str(manifest_path) if manifest_path else None,
        "dashboardPath": str(dashboard_path) if dashboard_path else None,
    }


def _resolve_strip_path(out_dir: Path, raw_src: str, asset_key: str) -> Optional[Path]:
    if raw_src:
        p = Path(raw_src)
        if p.is_absolute() and p.exists():
            return p
        cand = out_dir / raw_src
        if cand.exists():
            return cand
        cand2 = out_dir / p.name
        if cand2.exists():
            return cand2
        for parent in out_dir.parents:
            cand3 = parent / raw_src
            if cand3.exists():
                return cand3
    fallback_webp = out_dir / f"{asset_key}.webp"
    if fallback_webp.exists():
        return fallback_webp
    fallback_png = out_dir / f"{asset_key}.png"
    if fallback_png.exists():
        return fallback_png
    return None


def apply_review_overrides(out_dir: str | Path, overrides_path: str | Path) -> dict:
    """Apply exported ``review_overrides.json`` from the phone HTML dashboard.

    - Applies horizontal flips in place via ``apply_flip_to_strip`` (and mirrors stills).
    - Updates ``anchorX`` / ``baselineY`` inside ``manifest.json``.
    - Marks ``rejected`` items back to ``pending`` inside ``job_state.json`` (ready for ``--resume``).
    - Marks ``approved`` items as ``done`` inside ``job_state.json`` (and clears ``needsReview``).
    """
    dest_dir = Path(out_dir)
    ov_path = Path(overrides_path)
    raw = json.loads(ov_path.read_text(encoding="utf-8"))
    if isinstance(raw, dict) and isinstance(raw.get("overrides"), dict):
        overrides = raw["overrides"]
    elif isinstance(raw, dict):
        overrides = {k: v for k, v in raw.items() if isinstance(v, dict)}
    else:
        raise ValueError("review_overrides.json must be a JSON object")

    manifest_path = dest_dir / "manifest.json"
    manifest: Optional[dict] = (
        json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else None
    )
    job_state_path = dest_dir / "job_state.json"
    job_state: Optional[dict] = (
        json.loads(job_state_path.read_text(encoding="utf-8")) if job_state_path.exists() else None
    )

    manifest_dirty = False
    job_dirty = False

    flipped: List[str] = []
    nudged: List[str] = []
    approved: List[str] = []
    rejected: List[str] = []
    skipped: List[str] = []
    errors: List[dict] = []

    now_iso = datetime.now(timezone.utc).isoformat()

    for asset_key, entry in overrides.items():
        if not isinstance(entry, dict):
            skipped.append(str(asset_key))
            continue

        raw_dec = entry.get("decision") or entry.get("status")
        if raw_dec is not None and str(raw_dec).strip():
            status = str(raw_dec).lower().strip()
        elif entry.get("rejected") is True:
            status = "rejected"
        elif entry.get("approved") is True:
            status = "approved"
        else:
            status = ""
        want_flip = bool(entry.get("flipX", False))
        def _nonzero(val: object) -> bool:
            try:
                return val is not None and int(round(float(val))) != 0
            except (TypeError, ValueError):
                return False

        has_anchor = entry.get("anchorX") is not None or any(
            _nonzero(entry.get(k)) for k in ("anchorXOffset", "anchorDeltaX", "dx")
        )
        has_baseline = entry.get("baselineY") is not None or any(
            _nonzero(entry.get(k)) for k in ("baselineYOffset", "baselineDeltaY", "dy")
        )
        note = str(entry.get("note", "")).strip()

        anim_meta = (
            manifest.get("animations", {}).get(asset_key)
            if isinstance(manifest, dict) and isinstance(manifest.get("animations"), dict)
            else None
        )

        try:
            # 0. Per-cell frame timeline edits (flip individual cells, delete, clone, reorder!)
            frame_edits = entry.get("frameEdits")
            if isinstance(frame_edits, list) and frame_edits:
                stage_meta_path = dest_dir / "stage_layers.json"
                stage_meta = (
                    json.loads(stage_meta_path.read_text(encoding="utf-8"))
                    if stage_meta_path.exists()
                    else None
                )
                stage_anim = (
                    stage_meta.get("animations", {}).get(asset_key)
                    if isinstance(stage_meta, dict) and isinstance(stage_meta.get("animations"), dict)
                    else None
                )
                meta_ref = anim_meta if isinstance(anim_meta, dict) else (stage_anim if isinstance(stage_anim, dict) else None)
                src_hint = str(meta_ref.get("src", "")) if isinstance(meta_ref, dict) else ""
                strip_path = _resolve_strip_path(dest_dir, src_hint, asset_key)
                if strip_path and strip_path.exists():
                    with Image.open(strip_path) as sim:
                        rgba = sim.convert("RGBA")
                        orig_n = int(meta_ref.get("frames", 1)) if isinstance(meta_ref, dict) else 1
                        cw = int(meta_ref.get("cellWidth", rgba.width // max(1, orig_n))) if isinstance(meta_ref, dict) else (rgba.width // max(1, orig_n))
                        ch = int(meta_ref.get("cellHeight", rgba.height)) if isinstance(meta_ref, dict) else rgba.height
                        src_cells = [rgba.crop((i * cw, 0, (i + 1) * cw, ch)) for i in range(max(1, orig_n))]
                        out_cells: List[Image.Image] = []
                        for ce in frame_edits:
                            if not isinstance(ce, dict):
                                continue
                            si = int(ce.get("srcIndex", 0))
                            if 0 <= si < len(src_cells):
                                cell = src_cells[si].copy()
                                if ce.get("flipX"):
                                    cell = ImageOps.mirror(cell)
                                out_cells.append(cell)
                        if out_cells:
                            repacked = Image.new("RGBA", (cw * len(out_cells), ch), (0, 0, 0, 0))
                            for oi, cell in enumerate(out_cells):
                                repacked.paste(cell, (oi * cw, 0))
                            if strip_path.suffix.lower() == ".webp":
                                save_webp(repacked, strip_path)
                            else:
                                repacked.save(strip_path)
                            if isinstance(anim_meta, dict):
                                anim_meta["frames"] = len(out_cells)
                                manifest_dirty = True
                            if isinstance(stage_anim, dict) and stage_meta is not None:
                                stage_anim["frames"] = len(out_cells)
                                _atomic_write_json(stage_meta_path, stage_meta)
                            flipped.append(f"{asset_key}:cells({len(out_cells)})")
                else:
                    errors.append({"key": asset_key, "error": "Strip file not found for frameEdits"})

            # 1. Horizontal flip (whole strip or still)
            if want_flip:
                if isinstance(anim_meta, dict):
                    strip_path = _resolve_strip_path(dest_dir, str(anim_meta.get("src", "")), asset_key)
                    if strip_path:
                        cw = int(anim_meta.get("cellWidth", 280))
                        ch = int(anim_meta.get("cellHeight", 240))
                        fn = int(anim_meta.get("frames", 1))
                        apply_flip_to_strip(strip_path, cw, ch, fn)
                        flipped.append(asset_key)
                    else:
                        errors.append({"key": asset_key, "error": "Strip file not found for flip"})
                else:
                    # Try flipping still image (portrait, cutIn, vn:<expr>, stage layer)
                    still_target: Optional[Path] = None
                    if asset_key == "portrait" and manifest and manifest.get("portrait"):
                        still_target = _resolve_strip_path(dest_dir, str(manifest["portrait"]), "portrait")
                    elif asset_key == "cutIn" and manifest and manifest.get("cutIn"):
                        still_target = _resolve_strip_path(dest_dir, str(manifest["cutIn"]), "cutIn")
                    elif asset_key.startswith("vn:") and manifest and isinstance(manifest.get("vnPortraits"), dict):
                        expr = asset_key.split(":", 1)[1]
                        still_target = _resolve_strip_path(dest_dir, str(manifest["vnPortraits"].get(expr, "")), expr)
                    else:
                        still_target = _resolve_strip_path(dest_dir, "", asset_key)
                    if still_target and still_target.exists():
                        with Image.open(still_target) as im:
                            mirrored = ImageOps.mirror(im.convert("RGBA"))
                            if still_target.suffix.lower() == ".webp":
                                save_webp(mirrored, still_target)
                            else:
                                mirrored.save(still_target)
                        flipped.append(asset_key)
                    else:
                        skipped.append(asset_key)

            # 2. anchorX / baselineY updates in manifest.json
            if isinstance(anim_meta, dict) and (has_anchor or has_baseline):
                cw = int(anim_meta.get("cellWidth", 280))
                ch = int(anim_meta.get("cellHeight", 240))
                if entry.get("anchorX") is not None:
                    ax = int(round(float(entry["anchorX"])))
                else:
                    dx_val = entry.get("anchorXOffset", entry.get("anchorDeltaX", entry.get("dx", 0)))
                    ax = int(anim_meta.get("anchorX", cw // 2)) + int(round(float(dx_val or 0)))
                if entry.get("baselineY") is not None:
                    by = int(round(float(entry["baselineY"])))
                else:
                    dy_val = entry.get("baselineYOffset", entry.get("baselineDeltaY", entry.get("dy", 0)))
                    by = int(anim_meta.get("baselineY", ch - 16)) + int(round(float(dy_val or 0)))
                anim_meta["anchorX"] = max(0, min(cw, ax))
                anim_meta["baselineY"] = max(0, min(ch, by))
                nudged.append(asset_key)
                manifest_dirty = True

            # 3. Manifest review status flags
            if isinstance(anim_meta, dict):
                if status == "approved":
                    anim_meta.pop("needsReview", None)
                    manifest_dirty = True
                elif status == "rejected":
                    anim_meta["needsReview"] = True
                    manifest_dirty = True

            # 4. Update job_state.json (supports both JobState v2.0 list and legacy dict formats)
            if isinstance(job_state, dict):
                items = job_state.get("items")
                jitem: Optional[dict] = None
                if isinstance(items, dict):
                    jitem = items.get(asset_key)
                    if jitem is None and status in ("approved", "rejected"):
                        jitem = {
                            "id": asset_key,
                            "kind": "animation" if isinstance(anim_meta, dict) else "asset",
                            "tier": str((anim_meta or {}).get("tier", "volume")),
                            "status": "pending",
                            "model_used": "",
                            "attempts": 0,
                            "repair_attempts": 0,
                            "qa_score": None,
                            "issues": [],
                            "output_path": str((anim_meta or {}).get("src", "")),
                            "metadata": {},
                            "updated_at": now_iso,
                            "error": "",
                        }
                        items[asset_key] = jitem
                elif isinstance(items, list):
                    for cand in items:
                        if isinstance(cand, dict) and str(cand.get("id", "")) == asset_key:
                            jitem = cand
                            break
                    if jitem is None and status in ("approved", "rejected"):
                        jitem = {
                            "id": asset_key,
                            "kind": "animation" if isinstance(anim_meta, dict) else "asset",
                            "tier": str((anim_meta or {}).get("tier", "volume")),
                            "status": "pending",
                            "model_used": "",
                            "attempts": 0,
                            "repair_attempts": 0,
                            "qa_score": None,
                            "issues": [],
                            "output_path": str((anim_meta or {}).get("src", "")),
                            "metadata": {},
                            "updated_at": now_iso,
                            "error": "",
                        }
                        items.append(jitem)
                if isinstance(jitem, dict):
                    if status == "rejected":
                        jitem["status"] = "pending"
                        jitem["updated_at"] = now_iso
                        if note:
                            jitem.setdefault("metadata", {})["review_note"] = note
                            issues = jitem.setdefault("issues", [])
                            if isinstance(issues, list) and note not in issues:
                                issues.append(note)
                        job_dirty = True
                    elif status == "approved":
                        jitem["status"] = "done"
                        jitem["error"] = ""
                        jitem["updated_at"] = now_iso
                        if note:
                            jitem.setdefault("metadata", {})["review_note"] = note
                        job_dirty = True
                    elif note:
                        jitem.setdefault("metadata", {})["review_note"] = note
                        job_dirty = True

            if status == "approved":
                approved.append(asset_key)
            elif status == "rejected":
                rejected.append(asset_key)
        except Exception as exc:
            errors.append({"key": asset_key, "error": str(exc)})

    if manifest_dirty and manifest is not None:
        _atomic_write_json(manifest_path, manifest)
    if job_dirty and job_state is not None:
        raw_items = job_state.get("items")
        iterable = raw_items.values() if isinstance(raw_items, dict) else (raw_items if isinstance(raw_items, list) else [])
        counts = {"pending": 0, "done": 0, "failed": 0, "needs_review": 0, "skipped": 0}
        total = 0
        for it in iterable:
            if not isinstance(it, dict):
                continue
            total += 1
            st = str(it.get("status", "pending")).lower()
            if st in counts:
                counts[st] += 1
            else:
                counts[st] = counts.get(st, 0) + 1
        job_state["total_items"] = total
        job_state["counts_by_status"] = counts
        job_state["updated_at"] = now_iso
        _atomic_write_json(job_state_path, job_state)

    return {
        "outDir": str(dest_dir),
        "overridesPath": str(ov_path),
        "flipped": flipped,
        "nudged": nudged,
        "approved": approved,
        "rejected": rejected,
        "skipped": skipped,
        "errors": errors,
        "manifestUpdated": manifest_dirty,
        "jobStateUpdated": job_dirty,
    }
