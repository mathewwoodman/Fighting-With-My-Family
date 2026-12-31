"""Phone-friendly self-contained static HTML review dashboard for Flow Studio assets.

Emits a single offline HTML file with inline CSS/JS and compact base64 previews
(zero localhost server, zero external CDN calls, zero broken relative paths) suitable
for reviewing fighting-game sprites, portraits, VN busts, cut-ins, VFX, and stage
layers directly on an Android phone.
"""

from __future__ import annotations

import base64
import html
import json
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PIL import Image

IMAGE_EXTS = {".webp", ".png", ".jpg", ".jpeg"}


def _is_magenta_spill(r: int, g: int, b: int) -> bool:
    return r > 140 and b > 140 and g < 110 and (r - g) > 55 and (b - g) > 55


def _count_magenta_edge_pixels(img: Image.Image, max_sample_side: int = 420) -> int:
    """Fast heuristic count of magenta halo pixels near transparency edges."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if max(w, h) > max_sample_side:
        scale = max_sample_side / max(w, h)
        rgba = rgba.resize(
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            Image.Resampling.NEAREST,
        )
        w, h = rgba.size
    px = rgba.load()
    if px is None:
        return 0
    hits = 0
    has_transparency = False
    for y in range(h):
        for x in range(w):
            a = px[x, y][3]
            if a < 16:
                has_transparency = True
                continue
            r, g, b = px[x, y][:3]
            if not _is_magenta_spill(r, g, b):
                continue
            # Check immediate 4-neighbors for transparent background
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if nx < 0 or ny < 0 or nx >= w or ny >= h or px[nx, ny][3] < 16:
                    hits += 1
                    break
    return hits if has_transparency else 0


def _encode_image_data_url(
    img: Image.Image,
    max_width: int,
    max_height: int,
    preserve_alpha: bool = True,
    quality: int = 78,
) -> Tuple[str, float, int, int]:
    """Resize image cleanly if larger than max bounds and encode as base64 data URL.

    Returns (data_url, scale_factor, encoded_w, encoded_h).
    """
    orig_w, orig_h = img.size
    scale = min(1.0, max_width / max(1, orig_w), max_height / max(1, orig_h))
    work = img
    if scale < 0.999:
        nw = max(1, int(round(orig_w * scale)))
        nh = max(1, int(round(orig_h * scale)))
        work = img.resize((nw, nh), Image.Resampling.LANCZOS)
    else:
        scale = 1.0

    buf = BytesIO()
    if preserve_alpha:
        rgba = work.convert("RGBA")
        rgba.save(buf, format="WEBP", quality=quality, alpha_quality=88, method=4)
        mime = "image/webp"
    else:
        rgb = work.convert("RGB")
        rgb.save(buf, format="JPEG", quality=quality, optimize=True)
        mime = "image/jpeg"
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:{mime};base64,{b64}", round(scale, 6), work.width, work.height


def _resolve_asset_file(out_dir: Path, raw_src: str) -> Optional[Path]:
    if not raw_src:
        return None
    p = Path(raw_src)
    if p.is_absolute() and p.exists():
        return p
    direct = out_dir / raw_src
    if direct.exists():
        return direct
    by_name = out_dir / p.name
    if by_name.exists():
        return by_name
    # Try last 2 path components (e.g. vn/neutral.webp, fx/spark.webp)
    if len(p.parts) >= 2:
        sub = out_dir / Path(*p.parts[-2:])
        if sub.exists():
            return sub
    # Try repo root relative lookup (e.g. assets/fighters/<id>/idle.webp)
    for parent in out_dir.parents:
        cand = parent / raw_src
        if cand.exists():
            return cand
    return None


def _load_json_if_exists(path: Path) -> Optional[dict]:
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _extract_job_items(job_state: Optional[dict]) -> Dict[str, dict]:
    """Normalize job_state items into a dict keyed by item id."""
    if not job_state:
        return {}
    raw_items = job_state.get("items")
    out: Dict[str, dict] = {}
    if isinstance(raw_items, dict):
        for k, v in raw_items.items():
            if isinstance(v, dict):
                entry = dict(v)
                entry.setdefault("id", str(k))
                out[str(k)] = entry
    elif isinstance(raw_items, list):
        for v in raw_items:
            if isinstance(v, dict) and v.get("id"):
                out[str(v["id"])] = dict(v)
    return out


def _extract_summary(job_state: Optional[dict], items: List[dict]) -> dict:
    done = 0
    needs_review = 0
    failed = 0
    pending = 0
    skipped = 0

    for it in items:
        st = str(it.get("status", "done")).lower()
        if st in ("done", "approved"):
            done += 1
        elif st == "needs_review":
            needs_review += 1
        elif st in ("failed", "rejected", "error"):
            failed += 1
        elif st == "skipped":
            skipped += 1
        else:
            pending += 1

    likeness_calls = 0
    volume_calls = 0
    qa_calls = 0
    estimated_cost = 0.0
    cost_note = "approx"

    if job_state:
        budget = job_state.get("budget") or job_state.get("usage") or {}
        if isinstance(budget, dict):
            likeness_calls = int(budget.get("likeness_calls", budget.get("likenessCalls", 0)) or 0)
            volume_calls = int(budget.get("volume_calls", budget.get("volumeCalls", 0)) or 0)
            qa_calls = int(budget.get("qa_calls", budget.get("qaCalls", 0)) or 0)
            estimated_cost = float(
                budget.get("estimated_cost_usd", budget.get("estimatedCostUsd", 0.0)) or 0.0
            )
            if budget.get("cost_note"):
                cost_note = str(budget["cost_note"])
        if likeness_calls == 0 and volume_calls == 0 and qa_calls == 0:
            counts = job_state.get("counts") or {}
            if isinstance(counts, dict) and any(
                k in counts for k in ("likeness_calls", "volume_calls", "qa_calls")
            ):
                likeness_calls = int(counts.get("likeness_calls", 0) or 0)
                volume_calls = int(counts.get("volume_calls", 0) or 0)
                qa_calls = int(counts.get("qa_calls", 0) or 0)

        # Fallback: infer call counts from item attempts if no explicit budget block
        if likeness_calls == 0 and volume_calls == 0:
            for j_item in _extract_job_items(job_state).values():
                att = int(j_item.get("attempts", 0) or 0)
                rep = int(j_item.get("repair_attempts", 0) or 0)
                tier = str(j_item.get("tier", "volume")).lower()
                if tier == "likeness":
                    likeness_calls += att
                else:
                    volume_calls += att + rep
                if j_item.get("qa_score") is not None:
                    qa_calls += max(1, att)
            if estimated_cost == 0.0 and (likeness_calls or volume_calls or qa_calls):
                estimated_cost = round(
                    likeness_calls * 0.14 + volume_calls * 0.04 + qa_calls * 0.002,
                    3,
                )

    return {
        "total": len(items),
        "done": done,
        "needs_review": needs_review,
        "failed": failed,
        "pending": pending,
        "skipped": skipped,
        "likeness_calls": likeness_calls,
        "volume_calls": volume_calls,
        "qa_calls": qa_calls,
        "estimated_cost_usd": round(estimated_cost, 3),
        "cost_note": cost_note,
    }


def _build_card_from_image(
    asset_id: str,
    kind: str,
    img_path: Path,
    *,
    is_strip: bool = False,
    frames: int = 1,
    cell_w: int = 0,
    cell_h: int = 0,
    anchor_x: int = 0,
    baseline_y: int = 0,
    fps: int = 10,
    loop: bool = True,
    tier: str = "",
    status: str = "done",
    qa_score: Optional[int] = None,
    issues: Optional[List[str]] = None,
    contact_frame: Optional[int] = None,
    hitbox_hint: Optional[dict] = None,
    seam_score: Optional[float] = None,
    model_used: str = "",
    rel_path: str = "",
    error: str = "",
) -> dict:
    with Image.open(img_path) as raw:
        has_alpha = raw.mode in ("RGBA", "LA", "PA") or (
            raw.mode == "P" and "transparency" in raw.info
        )
        rgba = raw.convert("RGBA") if has_alpha else raw.convert("RGB")
        orig_w, orig_h = rgba.size

        if is_strip and frames > 1:
            if cell_w <= 0:
                cell_w = max(1, orig_w // frames)
            if cell_h <= 0:
                cell_h = orig_h
            if anchor_x <= 0:
                anchor_x = cell_w // 2
            if baseline_y <= 0:
                baseline_y = max(1, cell_h - 16)
            # Keep strips reasonably compact for Android phones while preserving sharp frames
            max_strip_w = 2400
            max_strip_h = 260
            data_url, preview_scale, enc_w, enc_h = _encode_image_data_url(
                rgba,
                max_width=max_strip_w,
                max_height=max_strip_h,
                preserve_alpha=True,
                quality=76,
            )
            magenta_edges = _count_magenta_edge_pixels(rgba) if has_alpha else 0
        else:
            if kind in ("stage_layer", "stage_thumb", "destructible", "reaction_prop"):
                max_w, max_h = 640, 360
                preserve = has_alpha
            elif kind in ("cut_in", "vfx"):
                max_w, max_h = 560, 320
                preserve = has_alpha
            else:
                max_w, max_h = 320, 320
                preserve = has_alpha
            data_url, preview_scale, enc_w, enc_h = _encode_image_data_url(
                rgba,
                max_width=max_w,
                max_height=max_h,
                preserve_alpha=preserve,
                quality=78,
            )
            magenta_edges = _count_magenta_edge_pixels(rgba) if has_alpha else 0
            if not is_strip:
                frames = 1
                cell_w = orig_w
                cell_h = orig_h

    return {
        "id": asset_id,
        "kind": kind,
        "isStrip": bool(is_strip and frames > 1),
        "dataUrl": data_url,
        "previewScale": preview_scale,
        "origWidth": orig_w,
        "origHeight": orig_h,
        "encWidth": enc_w,
        "encHeight": enc_h,
        "frames": frames,
        "cellWidth": cell_w,
        "cellHeight": cell_h,
        "anchorX": anchor_x,
        "baselineY": baseline_y,
        "fps": fps,
        "loop": loop,
        "tier": tier,
        "status": status,
        "qaScore": qa_score,
        "issues": list(issues or []),
        "contactFrame": contact_frame,
        "hitboxHint": hitbox_hint,
        "seamScore": seam_score,
        "modelUsed": model_used,
        "relPath": rel_path or img_path.name,
        "magentaEdges": magenta_edges,
        "error": error,
    }


def _find_job_meta(job_items: Dict[str, dict], *keys: str) -> dict:
    for k in keys:
        if k in job_items:
            return job_items[k]
    return {}


def _classify_extra_file(out_dir: Path, p: Path) -> str:
    rel = p.relative_to(out_dir)
    parts_low = [s.lower() for s in rel.parts]
    stem_low = p.stem.lower()
    if "vn" in parts_low:
        return "vn_portrait"
    if "fx" in parts_low or "vfx" in parts_low:
        return "vfx"
    if "destructibles" in parts_low or any(
        stem_low.endswith(sfx) for sfx in ("_intact", "_cracked", "_debris")
    ):
        return "destructible"
    if "reactions" in parts_low or "reaction" in stem_low:
        return "reaction_prop"
    if "portrait" in stem_low:
        return "portrait"
    if "cutin" in stem_low or "cut_in" in stem_low:
        return "cut_in"
    if "thumb" in stem_low:
        return "stage_thumb"
    if stem_low.startswith("_ref") or "reference" in stem_low:
        return "reference"
    if any(
        token in stem_low
        for token in ("sky", "far", "midground", "playable", "foreground", "mg_", "fg_")
    ):
        return "stage_layer"
    return "asset"


def _collect_cards(
    out_dir: Path,
    manifest: Optional[dict],
    stage_meta: Optional[dict],
    job_items: Dict[str, dict],
) -> List[dict]:
    cards: List[dict] = []
    seen_files: set[Path] = set()
    seen_ids: set[str] = set()

    # 1. Fighter manifest animations
    if manifest and isinstance(manifest.get("animations"), dict):
        anims = manifest["animations"]
        for key, meta in anims.items():
            if not isinstance(meta, dict):
                continue
            src = str(meta.get("src", ""))
            resolved = _resolve_asset_file(out_dir, src)
            jmeta = _find_job_meta(job_items, key, f"move:{key}", f"anim:{key}")
            if not resolved:
                if jmeta:
                    cards.append(
                        {
                            "id": key,
                            "kind": "animation",
                            "isStrip": False,
                            "dataUrl": "",
                            "previewScale": 1.0,
                            "origWidth": 0,
                            "origHeight": 0,
                            "encWidth": 0,
                            "encHeight": 0,
                            "frames": int(meta.get("frames", 1)),
                            "cellWidth": int(meta.get("cellWidth", 280)),
                            "cellHeight": int(meta.get("cellHeight", 240)),
                            "anchorX": int(meta.get("anchorX", 140)),
                            "baselineY": int(meta.get("baselineY", 224)),
                            "fps": int(meta.get("fps", 12)),
                            "loop": bool(meta.get("loop", True)),
                            "tier": str(meta.get("tier") or jmeta.get("tier") or "volume"),
                            "status": str(jmeta.get("status", "failed")),
                            "qaScore": jmeta.get("qa_score", meta.get("qaScore")),
                            "issues": list(jmeta.get("issues") or []),
                            "contactFrame": meta.get("contactFrame"),
                            "hitboxHint": meta.get("hitboxHint"),
                            "seamScore": None,
                            "modelUsed": str(jmeta.get("model_used", "")),
                            "relPath": src or f"{key}.webp",
                            "magentaEdges": 0,
                            "error": str(jmeta.get("error", "Missing output file")),
                        }
                    )
                    seen_ids.add(key)
                continue
            seen_files.add(resolved.resolve())
            seen_ids.add(key)
            status = str(jmeta.get("status") or ("needs_review" if meta.get("needsReview") else "done"))
            cards.append(
                _build_card_from_image(
                    key,
                    "animation",
                    resolved,
                    is_strip=int(meta.get("frames", 1)) > 1,
                    frames=int(meta.get("frames", 1)),
                    cell_w=int(meta.get("cellWidth", 280)),
                    cell_h=int(meta.get("cellHeight", 240)),
                    anchor_x=int(meta.get("anchorX", 140)),
                    baseline_y=int(meta.get("baselineY", 224)),
                    fps=int(meta.get("fps", 12)),
                    loop=bool(meta.get("loop", True)),
                    tier=str(meta.get("tier") or jmeta.get("tier") or "volume"),
                    status=status,
                    qa_score=jmeta.get("qa_score", meta.get("qaScore")),
                    issues=jmeta.get("issues"),
                    contact_frame=meta.get("contactFrame"),
                    hitbox_hint=meta.get("hitboxHint"),
                    model_used=str(jmeta.get("model_used", "")),
                    rel_path=str(resolved.relative_to(out_dir)) if out_dir in resolved.parents else resolved.name,
                    error=str(jmeta.get("error", "")),
                )
            )

        # Portrait from manifest
        if manifest.get("portrait"):
            rp = _resolve_asset_file(out_dir, str(manifest["portrait"]))
            if rp and rp.resolve() not in seen_files:
                seen_files.add(rp.resolve())
                seen_ids.add("portrait")
                jmeta = _find_job_meta(job_items, "portrait")
                cards.append(
                    _build_card_from_image(
                        "portrait",
                        "portrait",
                        rp,
                        tier=str(jmeta.get("tier") or "likeness"),
                        status=str(jmeta.get("status") or "done"),
                        qa_score=jmeta.get("qa_score"),
                        issues=jmeta.get("issues"),
                        model_used=str(jmeta.get("model_used", "")),
                        rel_path=str(rp.relative_to(out_dir)) if out_dir in rp.parents else rp.name,
                    )
                )

        # Cut-in from manifest
        if manifest.get("cutIn"):
            rc = _resolve_asset_file(out_dir, str(manifest["cutIn"]))
            if rc and rc.resolve() not in seen_files:
                seen_files.add(rc.resolve())
                seen_ids.add("cutIn")
                jmeta = _find_job_meta(job_items, "cutIn", "cut_in")
                cards.append(
                    _build_card_from_image(
                        "cutIn",
                        "cut_in",
                        rc,
                        tier=str(jmeta.get("tier") or "likeness"),
                        status=str(jmeta.get("status") or "done"),
                        qa_score=jmeta.get("qa_score"),
                        issues=jmeta.get("issues"),
                        model_used=str(jmeta.get("model_used", "")),
                        rel_path=str(rc.relative_to(out_dir)) if out_dir in rc.parents else rc.name,
                    )
                )

        # VN portraits from manifest
        vn_map = manifest.get("vnPortraits")
        if isinstance(vn_map, dict):
            for expr, vsrc in vn_map.items():
                rv = _resolve_asset_file(out_dir, str(vsrc))
                if rv and rv.resolve() not in seen_files:
                    vid = f"vn:{expr}"
                    seen_files.add(rv.resolve())
                    seen_ids.add(vid)
                    jmeta = _find_job_meta(job_items, vid, f"vn_{expr}", expr)
                    cards.append(
                        _build_card_from_image(
                            vid,
                            "vn_portrait",
                            rv,
                            tier=str(jmeta.get("tier") or "likeness"),
                            status=str(jmeta.get("status") or "done"),
                            qa_score=jmeta.get("qa_score"),
                            issues=jmeta.get("issues"),
                            model_used=str(jmeta.get("model_used", "")),
                            rel_path=str(rv.relative_to(out_dir)) if out_dir in rv.parents else rv.name,
                        )
                    )

        # FX sheets from manifest
        fx_map = manifest.get("fxSheets")
        if isinstance(fx_map, dict):
            for fx_key, fx_val in fx_map.items():
                src = fx_val.get("src", "") if isinstance(fx_val, dict) else str(fx_val)
                rfx = _resolve_asset_file(out_dir, src)
                if rfx and rfx.resolve() not in seen_files:
                    seen_files.add(rfx.resolve())
                    seen_ids.add(fx_key)
                    jmeta = _find_job_meta(job_items, fx_key, f"fx:{fx_key}")
                    frames_n = int(fx_val.get("frames", 1)) if isinstance(fx_val, dict) else 1
                    cards.append(
                        _build_card_from_image(
                            fx_key,
                            "vfx",
                            rfx,
                            is_strip=frames_n > 1,
                            frames=frames_n,
                            fps=int(fx_val.get("fps", 14)) if isinstance(fx_val, dict) else 14,
                            tier=str(jmeta.get("tier") or "volume"),
                            status=str(jmeta.get("status") or "done"),
                            qa_score=jmeta.get("qa_score"),
                            issues=jmeta.get("issues"),
                            model_used=str(jmeta.get("model_used", "")),
                            rel_path=str(rfx.relative_to(out_dir)) if out_dir in rfx.parents else rfx.name,
                        )
                    )

    # 2. Stage layers metadata (seam scores, destructibles, reaction props)
    seam_map: Dict[str, float] = {}
    if stage_meta:
        scores = stage_meta.get("seamScores") or stage_meta.get("seam_scores") or {}
        if isinstance(scores, dict):
            for k, v in scores.items():
                try:
                    seam_map[str(k)] = round(float(v), 2)
                except (TypeError, ValueError):
                    pass

        layers = stage_meta.get("layers")
        if isinstance(layers, dict):
            for role, lsrc in layers.items():
                rl = _resolve_asset_file(out_dir, str(lsrc))
                if rl and rl.resolve() not in seen_files:
                    seen_files.add(rl.resolve())
                    seen_ids.add(role)
                    jmeta = _find_job_meta(job_items, role, f"stage:{role}")
                    cards.append(
                        _build_card_from_image(
                            role,
                            "stage_layer",
                            rl,
                            tier=str(jmeta.get("tier") or ("likeness" if role == "sky" else "volume")),
                            status=str(jmeta.get("status") or "done"),
                            qa_score=jmeta.get("qa_score"),
                            issues=jmeta.get("issues"),
                            seam_score=seam_map.get(role),
                            model_used=str(jmeta.get("model_used", "")),
                            rel_path=str(rl.relative_to(out_dir)) if out_dir in rl.parents else rl.name,
                        )
                    )
        stage_anims = stage_meta.get("animations") or {}
        if isinstance(stage_anims, dict):
            for akey, ameta in stage_anims.items():
                if not isinstance(ameta, dict):
                    continue
                rl = _resolve_asset_file(out_dir, str(ameta.get("src", "")))
                if not rl or rl.resolve() in seen_files:
                    continue
                jmeta = _find_job_meta(job_items, akey, f"anim:{akey}", f"crowd:{akey}")
                seen_files.add(rl.resolve())
                seen_ids.add(akey)
                frames_n = max(1, int(ameta.get("frames", 1)))
                cards.append(
                    _build_card_from_image(
                        akey,
                        "stage_animation",
                        rl,
                        is_strip=frames_n > 1,
                        frames=frames_n,
                        fps=int(ameta.get("fps", 8)),
                        loop=bool(ameta.get("loop", True)),
                        tier=str(jmeta.get("tier") or ameta.get("tier") or "likeness"),
                        status=str(jmeta.get("status") or "done"),
                        qa_score=jmeta.get("qa_score"),
                        issues=jmeta.get("issues"),
                        model_used=str(jmeta.get("model_used", "")),
                        rel_path=str(rl.relative_to(out_dir)) if out_dir in rl.parents else rl.name,
                    )
                )

    # 3. Scan any remaining image files inside out_dir (and immediate subdirs like vn/, fx/, destructibles/)
    if out_dir.exists():
        for p in sorted(out_dir.rglob("*")):
            if not p.is_file():
                continue
            if p.suffix.lower() not in IMAGE_EXTS:
                continue
            if p.resolve() in seen_files:
                continue
            rel = p.relative_to(out_dir)
            # Skip hidden/temp directories
            if any(part.startswith(".") or part == "__pycache__" for part in rel.parts):
                continue
            kind = _classify_extra_file(out_dir, p)
            asset_id = rel.with_suffix("").as_posix().replace("/", ":")
            if asset_id in seen_ids:
                asset_id = p.name
            jmeta = _find_job_meta(job_items, asset_id, p.stem, rel.as_posix())
            seen_files.add(p.resolve())
            seen_ids.add(asset_id)
            cards.append(
                _build_card_from_image(
                    asset_id,
                    kind,
                    p,
                    tier=str(jmeta.get("tier") or ("likeness" if kind in ("portrait", "vn_portrait", "cut_in", "reference") else "volume")),
                    status=str(jmeta.get("status") or "done"),
                    qa_score=jmeta.get("qa_score"),
                    issues=jmeta.get("issues"),
                    seam_score=seam_map.get(p.stem),
                    model_used=str(jmeta.get("model_used", "")),
                    rel_path=rel.as_posix(),
                    error=str(jmeta.get("error", "")),
                )
            )

    # 4. Add remaining job_state items that had no output file yet (failed / pending / needs_review)
    for jid, jmeta in job_items.items():
        if jid in seen_ids:
            continue
        cards.append(
            {
                "id": jid,
                "kind": str(jmeta.get("kind", "job")),
                "isStrip": False,
                "dataUrl": "",
                "previewScale": 1.0,
                "origWidth": 0,
                "origHeight": 0,
                "encWidth": 0,
                "encHeight": 0,
                "frames": 1,
                "cellWidth": 0,
                "cellHeight": 0,
                "anchorX": 0,
                "baselineY": 0,
                "fps": 12,
                "loop": False,
                "tier": str(jmeta.get("tier", "volume")),
                "status": str(jmeta.get("status", "pending")),
                "qaScore": jmeta.get("qa_score"),
                "issues": list(jmeta.get("issues") or []),
                "contactFrame": None,
                "hitboxHint": None,
                "seamScore": None,
                "modelUsed": str(jmeta.get("model_used", "")),
                "relPath": str(jmeta.get("output_path") or ""),
                "magentaEdges": 0,
                "error": str(jmeta.get("error") or ""),
            }
        )
        seen_ids.add(jid)

    # Sort so needs_review / failed appear first for fast mobile triage
    priority = {"needs_review": 0, "failed": 1, "rejected": 1, "pending": 2, "done": 3, "approved": 3, "skipped": 4}
    cards.sort(key=lambda c: (priority.get(str(c.get("status", "done")).lower(), 5), c["kind"], c["id"]))
    return cards


def _render_html(payload: dict) -> str:
    safe_title = html.escape(str(payload["title"]))
    raw_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<title>{safe_title}</title>
<style>
  :root {{
    --bg: #0b1120;
    --surface: #131c31;
    --surface-2: #1c2842;
    --border: #2a3a5c;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --ok: #22c55e;
    --warn: #f59e0b;
    --bad: #ef4444;
    --likeness: #c084fc;
    --volume: #38bdf8;
  }}
  * {{ box-sizing: border-box; -webkit-tap-highlight-color: transparent; }}
  body {{
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    padding-bottom: 92px;
  }}
  header {{
    position: sticky;
    top: 0;
    z-index: 30;
    background: rgba(11, 17, 32, 0.96);
    border-bottom: 1px solid var(--border);
    padding: 12px 14px 10px;
    backdrop-filter: blur(8px);
  }}
  .title-row {{ display: flex; justify-content: space-between; align-items: center; gap: 8px; }}
  h1 {{ margin: 0; font-size: 1.05rem; letter-spacing: 0.01em; }}
  .timestamp {{ font-size: 0.72rem; color: var(--muted); white-space: nowrap; }}
  .stats {{
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
    margin-top: 10px;
  }}
  .stat {{
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 6px 8px;
    text-align: center;
  }}
  .stat .v {{ font-size: 0.98rem; font-weight: 700; display: block; }}
  .stat .l {{ font-size: 0.66rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }}
  .stat.ok .v {{ color: var(--ok); }}
  .stat.warn .v {{ color: var(--warn); }}
  .stat.bad .v {{ color: var(--bad); }}
  .usage-bar {{
    margin-top: 8px;
    font-size: 0.74rem;
    color: var(--muted);
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    align-items: center;
  }}
  .usage-bar strong {{ color: var(--text); }}
  .filters {{
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding: 10px 14px 4px;
    scrollbar-width: none;
  }}
  .filters::-webkit-scrollbar {{ display: none; }}
  .chip {{
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--muted);
    border-radius: 999px;
    padding: 7px 12px;
    font-size: 0.78rem;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    min-height: 36px;
  }}
  .chip.active {{
    background: var(--accent);
    color: #081221;
    border-color: var(--accent);
  }}
  main {{
    padding: 8px 12px;
    display: grid;
    grid-template-columns: 1fr;
    gap: 12px;
  }}
  @media (min-width: 760px) {{
    main {{ grid-template-columns: repeat(2, minmax(0, 1fr)); max-width: 1280px; margin: 0 auto; }}
  }}
  .card {{
    background: var(--surface);
    border: 1.5px solid var(--border);
    border-radius: 14px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }}
  .card.ov-approved {{ border-color: var(--ok); }}
  .card.ov-rejected {{ border-color: var(--bad); }}
  .card-head {{
    padding: 10px 12px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    border-bottom: 1px solid rgba(42, 58, 92, 0.65);
  }}
  .card-title {{ font-size: 0.94rem; font-weight: 700; word-break: break-word; }}
  .card-sub {{ font-size: 0.71rem; color: var(--muted); margin-top: 2px; word-break: break-all; }}
  .badges {{ display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }}
  .badge {{
    font-size: 0.66rem;
    font-weight: 700;
    padding: 3px 7px;
    border-radius: 6px;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    background: var(--surface-2);
    color: var(--text);
  }}
  .badge.done, .badge.approved {{ background: rgba(34,197,94,0.18); color: #86efac; }}
  .badge.needs_review {{ background: rgba(245,158,11,0.2); color: #fcd34d; }}
  .badge.failed, .badge.rejected {{ background: rgba(239,68,68,0.2); color: #fca5a5; }}
  .badge.likeness {{ background: rgba(192,132,252,0.18); color: #d8b4fe; }}
  .badge.volume {{ background: rgba(56,189,248,0.16); color: #7dd3fc; }}
  .badge.halo {{ background: rgba(236,72,153,0.25); color: #f9a8d4; }}
  .stage-wrap {{
    position: relative;
    width: 100%;
    min-height: 210px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 8px;
  }}
  .bg-checker {{
    background-color: #d4d4d8;
    background-image:
      linear-gradient(45deg, #9ca3af 25%, transparent 25%),
      linear-gradient(-45deg, #9ca3af 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #9ca3af 75%),
      linear-gradient(-45deg, transparent 75%, #9ca3af 75%);
    background-size: 18px 18px;
    background-position: 0 0, 0 9px, 9px -9px, -9px 0;
  }}
  .bg-dark {{ background: #0f172a; }}
  .bg-lime {{ background: #16a34a; }}
  .bg-white {{ background: #f8fafc; }}
  .preview-box {{
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    max-width: 100%;
  }}
  .preview-box canvas, .preview-box img {{
    display: block;
    max-width: 100%;
    max-height: 240px;
    height: auto;
    image-rendering: auto;
  }}
  .flipped {{ transform: scaleX(-1); }}
  .crosshair {{
    position: absolute;
    inset: 0;
    pointer-events: none;
  }}
  .ch-x {{
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1.5px;
    background: rgba(56, 189, 248, 0.9);
    box-shadow: 0 0 3px #000;
  }}
  .ch-y {{
    position: absolute;
    left: 0;
    right: 0;
    height: 1.5px;
    background: rgba(250, 204, 21, 0.95);
    box-shadow: 0 0 3px #000;
  }}
  .player-bar {{
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    padding: 8px 10px;
    background: var(--surface-2);
    border-top: 1px solid rgba(42, 58, 92, 0.65);
  }}
  .btn {{
    border: 1px solid var(--border);
    background: #0f172a;
    color: var(--text);
    border-radius: 9px;
    padding: 7px 10px;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    min-height: 40px;
    min-width: 40px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }}
  .btn:active {{ transform: scale(0.97); }}
  .btn.active {{ border-color: var(--accent); color: var(--accent); }}
  .btn.approve.active {{ background: rgba(34,197,94,0.22); border-color: var(--ok); color: #86efac; }}
  .btn.reject.active {{ background: rgba(239,68,68,0.22); border-color: var(--bad); color: #fca5a5; }}
  .btn.primary {{
    background: var(--accent);
    color: #081221;
    border-color: var(--accent);
    font-weight: 700;
  }}
  .fps-wrap {{
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 120px;
    font-size: 0.74rem;
    color: var(--muted);
  }}
  .fps-wrap input[type=range] {{ flex: 1; accent-color: var(--accent); min-height: 32px; }}
  .controls {{
    padding: 10px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }}
  .row-actions {{
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 6px;
  }}
  .nudges {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }}
  .nudge-box {{
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 6px 8px;
  }}
  .nudge-label {{
    display: flex;
    justify-content: space-between;
    font-size: 0.71rem;
    color: var(--muted);
    margin-bottom: 4px;
  }}
  .nudge-label strong {{ color: var(--text); }}
  .nudge-btns {{
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }}
  .nudge-btns .btn {{ min-height: 34px; min-width: 0; padding: 4px; font-size: 0.72rem; }}
  .note-input {{
    width: 100%;
    background: #0f172a;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 9px;
    padding: 8px 10px;
    font-size: 0.82rem;
    resize: vertical;
    min-height: 38px;
    font-family: inherit;
  }}
  .issues {{
    margin: 0;
    padding-left: 16px;
    font-size: 0.74rem;
    color: #fcd34d;
  }}
  .timeline-wrap {{
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 4px;
    border-top: 1px solid var(--border);
  }}
  .timeline-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.72rem;
    color: var(--muted);
    gap: 6px;
  }}
  .timeline-head strong {{ color: var(--text); }}
  .timeline-strip {{
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding: 4px 2px 8px;
    -webkit-overflow-scrolling: touch;
  }}
  .cell-card {{
    flex: 0 0 92px;
    background: #0b1120;
    border: 2px solid var(--border);
    border-radius: 10px;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-items: center;
    transition: border-color 0.1s;
  }}
  .cell-card.current {{ border-color: #facc15; box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.25); }}
  .cell-card.cell-flipped {{ border-color: #38bdf8; }}
  .cell-top {{
    width: 100%;
    display: flex;
    justify-content: space-between;
    font-size: 0.64rem;
    color: var(--muted);
    padding: 0 2px;
  }}
  .cell-top .tag-flip {{ color: #38bdf8; font-weight: 700; }}
  .cell-canvas {{
    width: 80px;
    height: 76px;
    object-fit: contain;
    background: repeating-conic-gradient(#1f2937 0% 25%, #111827 0% 50%) 50% / 12px 12px;
    border-radius: 6px;
    cursor: pointer;
    display: block;
  }}
  .cell-btns {{
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 3px;
    width: 100%;
  }}
  .cell-btns.row2 {{ grid-template-columns: repeat(2, 1fr); }}
  .cell-btn {{
    background: #1e293b;
    color: var(--text);
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 4px 0;
    font-size: 0.72rem;
    line-height: 1;
    cursor: pointer;
    touch-action: manipulation;
  }}
  .cell-btn:active {{ background: #334155; }}
  .cell-btn.active {{ background: #0284c7; border-color: #38bdf8; color: #fff; }}
  .cell-btn.danger {{ color: #fca5a5; }}
  .cell-btn:disabled {{ opacity: 0.3; cursor: not-allowed; }}
  .err-box {{
    padding: 18px 12px;
    font-size: 0.78rem;
    color: #fca5a5;
    background: rgba(239,68,68,0.08);
    text-align: center;
    width: 100%;
  }}
  .dock {{
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    background: rgba(11, 17, 32, 0.97);
    border-top: 1px solid var(--border);
    padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }}
  .dock-info {{ font-size: 0.76rem; color: var(--muted); line-height: 1.3; }}
  .dock-info strong {{ color: var(--text); }}
  .modal-backdrop {{
    position: fixed;
    inset: 0;
    background: rgba(2, 6, 23, 0.82);
    z-index: 60;
    display: none;
    align-items: flex-end;
    justify-content: center;
    padding: 12px;
  }}
  .modal-backdrop.open {{ display: flex; }}
  .modal {{
    width: 100%;
    max-width: 680px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-height: 82vh;
  }}
  .modal textarea {{
    width: 100%;
    min-height: 220px;
    background: #0b1120;
    color: #a5f3fc;
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.75rem;
  }}
  .modal-actions {{ display: flex; gap: 8px; flex-wrap: wrap; }}
  .empty {{ padding: 40px 16px; text-align: center; color: var(--muted); grid-column: 1 / -1; }}
</style>
</head>
<body>
<header>
  <div class="title-row">
    <h1 id="dashTitle">{safe_title}</h1>
    <span class="timestamp" id="dashTime"></span>
  </div>
  <div class="stats">
    <div class="stat ok"><span class="v" id="stDone">0</span><span class="l">Done</span></div>
    <div class="stat warn"><span class="v" id="stReview">0</span><span class="l">Review</span></div>
    <div class="stat bad"><span class="v" id="stFailed">0</span><span class="l">Failed</span></div>
    <div class="stat"><span class="v" id="stCost">$0</span><span class="l">Est Cost</span></div>
  </div>
  <div class="usage-bar" id="usageBar"></div>
</header>

<div class="filters" id="filters"></div>
<main id="cards"></main>

<div class="dock">
  <div class="dock-info" id="dockInfo">0 overrides ready</div>
  <div style="display:flex;gap:6px;">
    <button class="btn" id="btnResetAll" type="button">Reset</button>
    <button class="btn primary" id="btnExport" type="button">Export review_overrides.json</button>
  </div>
</div>

<div class="modal-backdrop" id="exportModal">
  <div class="modal">
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong>review_overrides.json</strong>
      <button class="btn" id="btnCloseModal" type="button">Close</button>
    </div>
    <div style="font-size:0.75rem;color:var(--muted);">Downloaded automatically if supported. You can also copy the JSON below directly on Android.</div>
    <textarea id="exportText" readonly></textarea>
    <div class="modal-actions">
      <button class="btn primary" id="btnCopyJson" type="button">Copy JSON</button>
      <button class="btn" id="btnDownloadAgain" type="button">Download File</button>
    </div>
  </div>
</div>

<script>
const DATA = {raw_json};
const STORAGE_KEY = "flow_review_" + (DATA.storageId || DATA.title || "default");
const BG_MODES = ["bg-dark", "bg-checker", "bg-lime", "bg-white"];
const BG_LABELS = {{ "bg-dark": "Dark", "bg-checker": "Checker", "bg-lime": "Green", "bg-white": "White" }};

let overrides = {{}};
try {{
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) overrides = JSON.parse(saved) || {{}};
}} catch (_) {{}}

let activeFilter = "all";
const players = [];
let lastExportJson = "";

function saveLocal() {{
  try {{ localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides)); }} catch (_) {{}}
  updateDock();
}}

function getOv(id) {{
  if (!overrides[id]) overrides[id] = {{}};
  return overrides[id];
}}

function hasChange(id) {{
  const o = overrides[id];
  if (!o) return false;
  return !!(
    o.status
    || o.flipX
    || o.anchorDeltaX
    || o.baselineDeltaY
    || (Array.isArray(o.frameEdits) && o.frameEdits.length > 0)
    || (o.note && o.note.trim())
  );
}}

function isFrameEditsDirty(item, edits) {{
  if (!Array.isArray(edits) || !item.isStrip) return false;
  if (edits.length !== item.frames) return true;
  for (let i = 0; i < edits.length; i++) {{
    if (edits[i].srcIndex !== i || !!edits[i].flipX) return true;
  }}
  return false;
}}

function buildExportPayload() {{
  const clean = {{}};
  for (const item of DATA.items) {{
    const o = overrides[item.id];
    if (!o || !hasChange(item.id)) continue;
    const entry = {{}};
    if (o.status) {{
      entry.decision = o.status;
      entry.status = o.status;
    }}
    if (o.flipX) entry.flipX = true;
    if (item.isStrip && Array.isArray(o.frameEdits) && isFrameEditsDirty(item, o.frameEdits)) {{
      entry.frameEdits = o.frameEdits.map((c) => ({{ srcIndex: c.srcIndex, flipX: !!c.flipX }}));
    }}
    const dx = Number(o.anchorDeltaX || 0);
    const dy = Number(o.baselineDeltaY || 0);
    if (item.isStrip && (dx !== 0 || dy !== 0)) {{
      entry.anchorXOffset = dx;
      entry.baselineYOffset = dy;
      entry.anchorX = Math.round(item.anchorX + dx);
      entry.baselineY = Math.round(item.baselineY + dy);
    }}
    if (o.note && o.note.trim()) entry.note = o.note.trim();
    clean[item.id] = entry;
  }}
  return {{
    schemaVersion: "2.0",
    targetId: DATA.storageId || DATA.title || "unknown",
    title: DATA.title,
    updatedAt: new Date().toISOString(),
    overrides: clean,
  }};
}}

function updateDock() {{
  let approved = 0, rejected = 0, flipped = 0, edited = 0;
  for (const item of DATA.items) {{
    const o = overrides[item.id];
    if (!o) continue;
    if (o.status === "approved") approved++;
    if (o.status === "rejected") rejected++;
    if (o.flipX) flipped++;
    if (isFrameEditsDirty(item, o.frameEdits) || o.anchorDeltaX || o.baselineDeltaY) edited++;
  }}
  document.getElementById("dockInfo").innerHTML =
    `<strong>${{approved}}</strong> ok · <strong>${{rejected}}</strong> retry · <strong>${{flipped}}</strong> flip · <strong>${{edited}}</strong> edit`;
}}

function renderHeader() {{
  const s = DATA.summary;
  document.getElementById("dashTime").textContent = (DATA.generatedAt || "").slice(0, 16).replace("T", " ") + " UTC";
  document.getElementById("stDone").textContent = s.done;
  document.getElementById("stReview").textContent = s.needs_review;
  document.getElementById("stFailed").textContent = s.failed + (s.pending ? ` (+${{s.pending}})` : "");
  document.getElementById("stCost").textContent = "$" + Number(s.estimated_cost_usd || 0).toFixed(2);
  document.getElementById("usageBar").innerHTML =
    `<span>Assets: <strong>${{s.total}}</strong></span>` +
    `<span>Likeness calls: <strong>${{s.likeness_calls}}</strong></span>` +
    `<span>Volume calls: <strong>${{s.volume_calls}}</strong></span>` +
    `<span>QA calls: <strong>${{s.qa_calls}}</strong></span>`;
}}

function renderFilters() {{
  const defs = [
    ["all", "All"],
    ["needs_review", "Needs Review"],
    ["failed", "Failed"],
    ["approved", "Approved"],
    ["rejected", "Rejected"],
    ["animation", "Strips"],
    ["still", "Stills"],
  ];
  const el = document.getElementById("filters");
  el.innerHTML = "";
  for (const [k, label] of defs) {{
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (activeFilter === k ? " active" : "");
    btn.textContent = label;
    btn.onclick = () => {{ activeFilter = k; renderFilters(); renderCards(); }};
    el.appendChild(btn);
  }}
}}

function matchesFilter(item) {{
  const o = overrides[item.id] || {{}};
  if (activeFilter === "all") return true;
  if (activeFilter === "needs_review") return item.status === "needs_review";
  if (activeFilter === "failed") return item.status === "failed" || item.status === "pending";
  if (activeFilter === "approved") return o.status === "approved";
  if (activeFilter === "rejected") return o.status === "rejected";
  if (activeFilter === "animation") return item.isStrip;
  if (activeFilter === "still") return !item.isStrip;
  return true;
}}

function renderCards() {{
  players.length = 0;
  const host = document.getElementById("cards");
  host.innerHTML = "";
  const list = DATA.items.filter(matchesFilter);
  if (!list.length) {{
    host.innerHTML = '<div class="empty">No assets match this filter.</div>';
    return;
  }}

  for (const item of list) {{
    const o = getOv(item.id);
    const card = document.createElement("article");
    card.className = "card" + (o.status === "approved" ? " ov-approved" : o.status === "rejected" ? " ov-rejected" : "");

    // Header
    const head = document.createElement("div");
    head.className = "card-head";
    const metaBits = [item.kind];
    if (item.isStrip) metaBits.push(`${{item.frames}}f · ${{item.cellWidth}}x${{item.cellHeight}}`);
    else if (item.origWidth) metaBits.push(`${{item.origWidth}}x${{item.origHeight}}`);
    if (item.contactFrame != null) metaBits.push(`contact F${{item.contactFrame}}`);
    if (item.seamScore != null) metaBits.push(`seam ${{item.seamScore}}`);
    const badges = [];
    if (item.tier) badges.push(`<span class="badge ${{item.tier}}">${{item.tier}}</span>`);
    badges.push(`<span class="badge ${{item.status}}">${{item.status.replace("_", " ")}}</span>`);
    if (item.qaScore != null) badges.push(`<span class="badge">QA ${{item.qaScore}}</span>`);
    if (item.magentaEdges > 8) badges.push(`<span class="badge halo">Magenta ${{item.magentaEdges}}px</span>`);
    head.innerHTML = `
      <div>
        <div class="card-title">${{esc(item.id)}}</div>
        <div class="card-sub">${{esc(metaBits.join(" · "))}}</div>
      </div>
      <div class="badges">${{badges.join("")}}</div>
    `;
    card.appendChild(head);

    // Stage preview area
    let bgIdx = item.magentaEdges > 8 ? 1 : 0; // auto-checker if halo detected
    const stageWrap = document.createElement("div");
    stageWrap.className = "stage-wrap " + BG_MODES[bgIdx];

    let canvas = null;
    let imgEl = null;
    let chX = null;
    let chY = null;
    let playerState = null;

    if (item.dataUrl) {{
      const pbox = document.createElement("div");
      pbox.className = "preview-box";
      if (item.isStrip) {{
        canvas = document.createElement("canvas");
        const sc = item.previewScale || 1;
        const cw = Math.max(1, item.encWidth / item.frames);
        const ch = Math.max(1, item.encHeight);
        canvas.width = Math.round(cw);
        canvas.height = Math.round(ch);
        if (o.flipX) canvas.classList.add("flipped");
        pbox.appendChild(canvas);

        const chWrap = document.createElement("div");
        chWrap.className = "crosshair";
        chX = document.createElement("div");
        chX.className = "ch-x";
        chY = document.createElement("div");
        chY.className = "ch-y";
        chWrap.appendChild(chX);
        chWrap.appendChild(chY);
        pbox.appendChild(chWrap);

        const img = new Image();
        const initialEdits = Array.isArray(o.frameEdits) && o.frameEdits.length
          ? o.frameEdits.map((c) => ({{ srcIndex: Number(c.srcIndex) || 0, flipX: !!c.flipX }}))
          : Array.from({{ length: item.frames }}, (_, idx) => ({{ srcIndex: idx, flipX: false }}));
        o.frameEdits = initialEdits;
        playerState = {{
          item,
          img,
          canvas,
          ctx: canvas.getContext("2d"),
          frame: 0,
          fps: item.fps || 10,
          playing: true,
          pingPong: false,
          dir: 1,
          acc: 0,
          loaded: false,
          cw,
          ch,
          edits: initialEdits,
          cellCards: [],
        }};
        img.onload = () => {{
          playerState.loaded = true;
          drawFrame(playerState);
          if (typeof renderTimeline === "function") renderTimeline();
        }};
        img.src = item.dataUrl;
        players.push(playerState);
      }} else {{
        imgEl = document.createElement("img");
        imgEl.src = item.dataUrl;
        imgEl.alt = item.id;
        if (o.flipX) imgEl.classList.add("flipped");
        pbox.appendChild(imgEl);
      }}
      stageWrap.appendChild(pbox);
    }} else {{
      const err = document.createElement("div");
      err.className = "err-box";
      err.textContent = item.error || "No preview image yet (pending or failed).";
      stageWrap.appendChild(err);
    }}
    card.appendChild(stageWrap);

    function updateCrosshair() {{
      if (!chX || !chY) return;
      const dx = Number(o.anchorDeltaX || 0);
      const dy = Number(o.baselineDeltaY || 0);
      const ax = item.anchorX + dx;
      const by = item.baselineY + dy;
      const pctX = Math.max(0, Math.min(100, (ax / Math.max(1, item.cellWidth)) * 100));
      const pctY = Math.max(0, Math.min(100, (by / Math.max(1, item.cellHeight)) * 100));
      chX.style.left = pctX + "%";
      chY.style.top = pctY + "%";
    }}
    updateCrosshair();

    // Player controls bar
    const pBar = document.createElement("div");
    pBar.className = "player-bar";
    if (item.isStrip && playerState) {{
      const getLen = () => Math.max(1, playerState.edits.length);
      const btnPlay = mkBtn("Pause", "btn active", () => {{
        playerState.playing = !playerState.playing;
        btnPlay.textContent = playerState.playing ? "Pause" : "Play";
        btnPlay.classList.toggle("active", playerState.playing);
      }});
      const btnPrev = mkBtn("◀", "btn", () => {{
        playerState.playing = false;
        btnPlay.textContent = "Play";
        btnPlay.classList.remove("active");
        playerState.frame = (playerState.frame - 1 + getLen()) % getLen();
        drawFrame(playerState);
      }});
      const btnNext = mkBtn("▶", "btn", () => {{
        playerState.playing = false;
        btnPlay.textContent = "Play";
        btnPlay.classList.remove("active");
        playerState.frame = (playerState.frame + 1) % getLen();
        drawFrame(playerState);
      }});
      const lblFrame = document.createElement("span");
      lblFrame.style.cssText = "font-size:0.74rem;min-width:42px;text-align:center;color:var(--muted);";
      lblFrame.textContent = `1/${{getLen()}}`;
      playerState.lblFrame = lblFrame;
      playerState.btnPlay = btnPlay;

      const btnPing = mkBtn("Loop", "btn", () => {{
        playerState.pingPong = !playerState.pingPong;
        btnPing.textContent = playerState.pingPong ? "Ping-Pong" : "Loop";
        btnPing.classList.toggle("active", playerState.pingPong);
      }});

      const fpsWrap = document.createElement("label");
      fpsWrap.className = "fps-wrap";
      const fpsVal = document.createElement("span");
      fpsVal.textContent = `${{playerState.fps}}fps`;
      const range = document.createElement("input");
      range.type = "range";
      range.min = "2";
      range.max = "24";
      range.value = String(playerState.fps);
      range.oninput = () => {{
        playerState.fps = Number(range.value);
        fpsVal.textContent = `${{playerState.fps}}fps`;
      }};
      fpsWrap.appendChild(range);
      fpsWrap.appendChild(fpsVal);

      pBar.append(btnPlay, btnPrev, lblFrame, btnNext, btnPing, fpsWrap);
    }}
    const btnBg = mkBtn("BG: " + BG_LABELS[BG_MODES[bgIdx]], "btn", () => {{
      stageWrap.classList.remove(BG_MODES[bgIdx]);
      bgIdx = (bgIdx + 1) % BG_MODES.length;
      stageWrap.classList.add(BG_MODES[bgIdx]);
      btnBg.textContent = "BG: " + BG_LABELS[BG_MODES[bgIdx]];
    }});
    if (bgIdx === 1) btnBg.classList.add("active");
    pBar.appendChild(btnBg);
    card.appendChild(pBar);

    // Review controls
    const ctrl = document.createElement("div");
    ctrl.className = "controls";

    if (item.issues && item.issues.length) {{
      const ul = document.createElement("ul");
      ul.className = "issues";
      for (const iss of item.issues) {{
        const li = document.createElement("li");
        li.textContent = iss;
        ul.appendChild(li);
      }}
      ctrl.appendChild(ul);
    }}

    // Per-cell timeline editor (flip, reorder, clone, delete individual cells!)
    let renderTimeline = null;
    if (item.isStrip && playerState) {{
      const tlWrap = document.createElement("div");
      tlWrap.className = "timeline-wrap";
      const tlHead = document.createElement("div");
      tlHead.className = "timeline-head";
      const tlInfo = document.createElement("span");
      const btnResetCells = mkBtn("Reset cells", "btn", () => {{
        playerState.edits = Array.from({{ length: item.frames }}, (_, idx) => ({{ srcIndex: idx, flipX: false }}));
        o.frameEdits = playerState.edits;
        playerState.frame = 0;
        drawFrame(playerState);
        renderTimeline();
        saveLocal();
      }});
      btnResetCells.style.cssText = "padding:4px 8px;font-size:0.68rem;";
      tlHead.append(tlInfo, btnResetCells);

      const tlStrip = document.createElement("div");
      tlStrip.className = "timeline-strip";
      tlWrap.append(tlHead, tlStrip);
      ctrl.appendChild(tlWrap);

      renderTimeline = function () {{
        const edits = playerState.edits;
        const dirty = isFrameEditsDirty(item, edits);
        tlInfo.innerHTML = `<strong>${{edits.length}} cells</strong>${{dirty ? " (edited)" : ""}} · tap cell to inspect`;
        btnResetCells.disabled = !dirty;
        tlStrip.innerHTML = "";
        playerState.cellCards = [];
        edits.forEach((cell, idx) => {{
          const cc = document.createElement("div");
          cc.className = "cell-card"
            + (idx === playerState.frame ? " current" : "")
            + (cell.flipX ? " cell-flipped" : "");

          const top = document.createElement("div");
          top.className = "cell-top";
          const origLbl = cell.srcIndex !== idx ? ` (F${{cell.srcIndex + 1}})` : "";
          top.innerHTML = `<span>#${{idx + 1}}${{origLbl}}</span>${{cell.flipX ? '<span class="tag-flip">FLIP</span>' : ""}}`;
          cc.appendChild(top);

          const ccan = document.createElement("canvas");
          ccan.className = "cell-canvas";
          ccan.width = Math.max(1, Math.round(playerState.cw));
          ccan.height = Math.max(1, Math.round(playerState.ch));
          if (playerState.loaded) {{
            const cctx = ccan.getContext("2d");
            cctx.clearRect(0, 0, ccan.width, ccan.height);
            cctx.save();
            if (cell.flipX) {{
              cctx.translate(ccan.width, 0);
              cctx.scale(-1, 1);
            }}
            cctx.drawImage(playerState.img, cell.srcIndex * playerState.cw, 0, playerState.cw, playerState.ch, 0, 0, ccan.width, ccan.height);
            cctx.restore();
          }}
          ccan.onclick = () => {{
            playerState.playing = false;
            if (playerState.btnPlay) {{
              playerState.btnPlay.textContent = "Play";
              playerState.btnPlay.classList.remove("active");
            }}
            playerState.frame = idx;
            drawFrame(playerState);
          }};
          cc.appendChild(ccan);

          const bRow1 = document.createElement("div");
          bRow1.className = "cell-btns";
          const bLeft = document.createElement("button");
          bLeft.type = "button";
          bLeft.className = "cell-btn";
          bLeft.textContent = "←";
          bLeft.title = "Move cell left";
          bLeft.disabled = idx === 0;
          bLeft.onclick = () => {{
            const [m] = edits.splice(idx, 1);
            edits.splice(idx - 1, 0, m);
            playerState.frame = idx - 1;
            o.frameEdits = edits;
            drawFrame(playerState);
            renderTimeline();
            saveLocal();
          }};
          const bFlip = document.createElement("button");
          bFlip.type = "button";
          bFlip.className = "cell-btn" + (cell.flipX ? " active" : "");
          bFlip.textContent = "↔";
          bFlip.title = "Mirror flip THIS cell";
          bFlip.onclick = () => {{
            cell.flipX = !cell.flipX;
            o.frameEdits = edits;
            drawFrame(playerState);
            renderTimeline();
            saveLocal();
          }};
          const bRight = document.createElement("button");
          bRight.type = "button";
          bRight.className = "cell-btn";
          bRight.textContent = "→";
          bRight.title = "Move cell right";
          bRight.disabled = idx === edits.length - 1;
          bRight.onclick = () => {{
            const [m] = edits.splice(idx, 1);
            edits.splice(idx + 1, 0, m);
            playerState.frame = idx + 1;
            o.frameEdits = edits;
            drawFrame(playerState);
            renderTimeline();
            saveLocal();
          }};
          bRow1.append(bLeft, bFlip, bRight);
          cc.appendChild(bRow1);

          const bRow2 = document.createElement("div");
          bRow2.className = "cell-btns row2";
          const bClone = document.createElement("button");
          bClone.type = "button";
          bClone.className = "cell-btn";
          bClone.textContent = "⧉";
          bClone.title = "Duplicate cell";
          bClone.onclick = () => {{
            edits.splice(idx + 1, 0, {{ srcIndex: cell.srcIndex, flipX: !!cell.flipX }});
            playerState.frame = idx + 1;
            o.frameEdits = edits;
            drawFrame(playerState);
            renderTimeline();
            saveLocal();
          }};
          const bDel = document.createElement("button");
          bDel.type = "button";
          bDel.className = "cell-btn danger";
          bDel.textContent = "✕";
          bDel.title = "Delete cell";
          bDel.disabled = edits.length <= 1;
          bDel.onclick = () => {{
            if (edits.length <= 1) return;
            edits.splice(idx, 1);
            playerState.frame = Math.min(playerState.frame, edits.length - 1);
            o.frameEdits = edits;
            drawFrame(playerState);
            renderTimeline();
            saveLocal();
          }};
          bRow2.append(bClone, bDel);
          cc.appendChild(bRow2);

          tlStrip.appendChild(cc);
          playerState.cellCards.push(cc);
        }});
      }};
      renderTimeline();
    }}

    const row = document.createElement("div");
    row.className = "row-actions";
    const btnApp = mkBtn("Approve", "btn approve" + (o.status === "approved" ? " active" : ""), () => {{
      o.status = o.status === "approved" ? undefined : "approved";
      syncCardStatus();
      saveLocal();
    }});
    const btnRej = mkBtn("Reject (Retry)", "btn reject" + (o.status === "rejected" ? " active" : ""), () => {{
      o.status = o.status === "rejected" ? undefined : "rejected";
      syncCardStatus();
      saveLocal();
    }});
    const btnFlip = mkBtn("Flip All", "btn" + (o.flipX ? " active" : ""), () => {{
      o.flipX = !o.flipX;
      btnFlip.classList.toggle("active", !!o.flipX);
      if (canvas) canvas.classList.toggle("flipped", !!o.flipX);
      if (imgEl) imgEl.classList.toggle("flipped", !!o.flipX);
      saveLocal();
    }});
    row.append(btnApp, btnRej, btnFlip);
    ctrl.appendChild(row);

    function syncCardStatus() {{
      btnApp.classList.toggle("active", o.status === "approved");
      btnRej.classList.toggle("active", o.status === "rejected");
      card.classList.toggle("ov-approved", o.status === "approved");
      card.classList.toggle("ov-rejected", o.status === "rejected");
    }}

    if (item.isStrip) {{
      const nudges = document.createElement("div");
      nudges.className = "nudges";
      nudges.appendChild(mkNudgeBox("anchorX", item.anchorX, () => Number(o.anchorDeltaX || 0), (d) => {{
        o.anchorDeltaX = Number(o.anchorDeltaX || 0) + d;
        updateCrosshair();
        saveLocal();
      }}));
      nudges.appendChild(mkNudgeBox("baselineY", item.baselineY, () => Number(o.baselineDeltaY || 0), (d) => {{
        o.baselineDeltaY = Number(o.baselineDeltaY || 0) + d;
        updateCrosshair();
        saveLocal();
      }}));
      ctrl.appendChild(nudges);
    }}

    const note = document.createElement("textarea");
    note.className = "note-input";
    note.placeholder = "Optional review note (e.g. flipped cell 6, deleted cell 9)...";
    note.rows = 1;
    note.value = o.note || "";
    note.oninput = () => {{ o.note = note.value; saveLocal(); }};
    ctrl.appendChild(note);

    card.appendChild(ctrl);
    host.appendChild(card);
  }}
}}

function mkBtn(label, cls, fn) {{
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = label;
  b.onclick = fn;
  return b;
}}

function mkNudgeBox(name, base, getDelta, addDelta) {{
  const box = document.createElement("div");
  box.className = "nudge-box";
  const lbl = document.createElement("div");
  lbl.className = "nudge-label";
  const val = document.createElement("strong");
  const refresh = () => {{
    const d = getDelta();
    val.textContent = `${{Math.round(base + d)}}${{d ? ` (${{d > 0 ? "+" : ""}}${{d}})` : ""}}`;
  }};
  refresh();
  lbl.innerHTML = `<span>${{name}}</span>`;
  lbl.appendChild(val);
  box.appendChild(lbl);
  const btns = document.createElement("div");
  btns.className = "nudge-btns";
  for (const step of [-5, -1, 1, 5]) {{
    btns.appendChild(mkBtn(step > 0 ? `+${{step}}` : String(step), "btn", () => {{
      addDelta(step);
      refresh();
    }}));
  }}
  box.appendChild(btns);
  return box;
}}

function esc(s) {{
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}}

function drawFrame(st) {{
  if (!st.loaded) return;
  const edits = Array.isArray(st.edits) && st.edits.length ? st.edits : [{{ srcIndex: 0, flipX: false }}];
  const idx = Math.max(0, Math.min(edits.length - 1, st.frame));
  st.frame = idx;
  const cell = edits[idx];
  const ctx = st.ctx;
  ctx.clearRect(0, 0, st.canvas.width, st.canvas.height);
  ctx.save();
  if (cell.flipX) {{
    ctx.translate(st.canvas.width, 0);
    ctx.scale(-1, 1);
  }}
  const sx = cell.srcIndex * st.cw;
  ctx.drawImage(st.img, sx, 0, st.cw, st.ch, 0, 0, st.canvas.width, st.canvas.height);
  ctx.restore();
  if (st.lblFrame) st.lblFrame.textContent = `${{idx + 1}}/${{edits.length}}`;
  if (st.cellCards) {{
    st.cellCards.forEach((cc, i) => cc.classList.toggle("current", i === idx));
  }}
}}

let lastTs = 0;
function loop(ts) {{
  if (!lastTs) lastTs = ts;
  const dt = Math.min(0.1, (ts - lastTs) / 1000);
  lastTs = ts;
  for (const st of players) {{
    if (!st.playing || !st.loaded) continue;
    const len = Math.max(1, (st.edits && st.edits.length) || st.item.frames);
    st.acc += dt;
    const step = 1 / Math.max(1, st.fps);
    if (st.acc >= step) {{
      st.acc %= step;
      if (st.pingPong && len > 1) {{
        let next = st.frame + st.dir;
        if (next >= len) {{ st.dir = -1; next = len - 2; }}
        else if (next < 0) {{ st.dir = 1; next = 1; }}
        st.frame = next;
      }} else {{
        st.frame = (st.frame + 1) % len;
      }}
      drawFrame(st);
    }}
  }}
  requestAnimationFrame(loop);
}}

function triggerDownload(text) {{
  try {{
    const blob = new Blob([text], {{ type: "application/json" }});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "review_overrides.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }} catch (_) {{}}
}}

document.getElementById("btnExport").onclick = () => {{
  lastExportJson = JSON.stringify(buildExportPayload(), null, 2);
  document.getElementById("exportText").value = lastExportJson;
  document.getElementById("exportModal").classList.add("open");
  triggerDownload(lastExportJson);
}};
document.getElementById("btnCloseModal").onclick = () => {{
  document.getElementById("exportModal").classList.remove("open");
}};
document.getElementById("btnDownloadAgain").onclick = () => {{
  if (lastExportJson) triggerDownload(lastExportJson);
}};
document.getElementById("btnCopyJson").onclick = async () => {{
  const ta = document.getElementById("exportText");
  try {{
    if (navigator.clipboard && navigator.clipboard.writeText) {{
      await navigator.clipboard.writeText(ta.value);
    }} else {{
      ta.focus(); ta.select(); document.execCommand("copy");
    }}
    const b = document.getElementById("btnCopyJson");
    b.textContent = "Copied!";
    setTimeout(() => b.textContent = "Copy JSON", 1400);
  }} catch (_) {{
    ta.focus(); ta.select();
  }}
}};
document.getElementById("btnResetAll").onclick = () => {{
  if (!Object.keys(overrides).length) return;
  overrides = {{}};
  saveLocal();
  renderCards();
}};

renderHeader();
renderFilters();
renderCards();
updateDock();
requestAnimationFrame(loop);
</script>
</body>
</html>
"""


def build_review_dashboard(
    out_dir: str | Path,
    title: str = "Flow Studio Review",
    job_state_path: str | Path | None = None,
    out_html: str | Path | None = None,
) -> Path:
    """Build a single 100% self-contained, mobile-first offline HTML review dashboard.

    Scans ``job_state.json`` (if present), ``manifest.json``, ``stage_layers.json``,
    and visual asset files inside ``out_dir`` (fighter strips, portrait, VN busts,
    cut-ins, VFX, stage layers, destructibles, reaction props).
    """
    out_path = Path(out_dir)
    js_path = Path(job_state_path) if job_state_path else out_path / "job_state.json"
    html_path = Path(out_html) if out_html else out_path / "review_dashboard.html"

    job_state = _load_json_if_exists(js_path)
    manifest = _load_json_if_exists(out_path / "manifest.json")
    stage_meta = _load_json_if_exists(out_path / "stage_layers.json")
    job_items = _extract_job_items(job_state)

    cards = _collect_cards(out_path, manifest, stage_meta, job_items)
    summary = _extract_summary(job_state, cards)

    payload = {
        "schemaVersion": "2.0",
        "title": title,
        "storageId": out_path.name or "flow_studio",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "summary": summary,
        "items": cards,
    }
    html_doc = _render_html(payload)
    html_path.parent.mkdir(parents=True, exist_ok=True)
    html_path.write_text(html_doc, encoding="utf-8")
    return html_path
