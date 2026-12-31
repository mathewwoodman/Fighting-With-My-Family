"""Pure-Pillow image post-processing ported from Flow Sprite Studio:
chroma-keying, conservative 2px edge-only magenta halo cleanup, uniform grid slicing,
horizontal flipping, baseline/anchor alignment, horizontal strip packing, WebP export,
contact/hitbox heuristics, single-frame splicing, portrait/thumb/seam helpers,
destructible prop packing, and manifest.json updates."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PIL import Image, ImageOps


def hex_to_rgb(hex_color: str) -> Tuple[int, int, int]:
    h = hex_color.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def chroma_key_image(
    img: Image.Image,
    chroma_hex: str = "#FF00FF",
    threshold: float = 92.0,
    soft_band: float = 28.0,
) -> Image.Image:
    """Port of StageCreatorStudio decodeAndChromaKey (threshold=92, softBand=28)."""
    rgba = img.convert("RGBA")
    kr, kg, kb = hex_to_rgb(chroma_hex)
    px = rgba.load()
    w, h = rgba.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            dist = math.sqrt((r - kr) ** 2 + (g - kg) ** 2 + (b - kb) ** 2)
            if dist < threshold:
                px[x, y] = (r, g, b, 0)
            elif dist < threshold + soft_band:
                na = int(round(a * ((dist - threshold) / soft_band)))
                px[x, y] = (r, g, b, max(0, min(255, na)))
    return rgba


def _is_magenta_spill(r: int, g: int, b: int) -> bool:
    return r > 125 and b > 120 and g < 135 and (r - g) > 38 and (b - g) > 36


def remove_tiny_specks(img: Image.Image, max_pixels: int = 24) -> Image.Image:
    """Remove tiny disconnected stray dust/dot islands (<= max_pixels) left by chroma-keying."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    visited = bytearray(w * h)
    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            if visited[idx] or px[x, y][3] < 24:
                continue
            stack = [(x, y)]
            visited[idx] = 1
            comp = [(x, y)]
            too_big = False
            while stack:
                cx, cy = stack.pop()
                for ny in (cy - 1, cy, cy + 1):
                    if ny < 0 or ny >= h:
                        continue
                    nrow = ny * w
                    for nx in (cx - 1, cx, cx + 1):
                        if nx < 0 or nx >= w:
                            continue
                        nidx = nrow + nx
                        if visited[nidx] or px[nx, ny][3] < 24:
                            continue
                        visited[nidx] = 1
                        if len(comp) <= max_pixels:
                            comp.append((nx, ny))
                        else:
                            too_big = True
                        stack.append((nx, ny))
            if not too_big and len(comp) <= max_pixels:
                for sx, sy in comp:
                    r, g, b, _ = px[sx, sy]
                    px[sx, sy] = (r, g, b, 0)
    return rgba


def detect_sheet_defects(
    raw_sheet: Image.Image,
    cols: int,
    rows: int,
    chroma_hex: str = "#FF00FF",
) -> List[str]:
    """Zero-API pure-Pillow detector for catastrophic sprite-sheet generation defects:
    1. Fake grey/white transparency checkerboard or non-magenta background
    2. Visible dark/solid grid divider lines drawn along cell boundaries
    3. Character body/props crossing right through interior cell seams
    """
    issues: List[str] = []
    rgb = raw_sheet.convert("RGBA")
    w, h = rgb.size
    px = rgb.load()
    kr, kg, kb = hex_to_rgb(chroma_hex)

    def _is_bg(x: int, y: int) -> bool:
        r, g, b, a = px[x, y]
        if a < 24:
            return True
        return math.sqrt((r - kr) ** 2 + (g - kg) ** 2 + (b - kb) ** 2) < 115.0

    # 1. Sample 4 corners + outer border points to confirm flat magenta or true alpha
    border_pts = []
    for fx in (0.01, 0.04, 0.25, 0.50, 0.75, 0.96, 0.99):
        border_pts.append((min(w - 1, int(w * fx)), 2))
        border_pts.append((min(w - 1, int(w * fx)), h - 3))
    for fy in (0.01, 0.04, 0.33, 0.66, 0.96, 0.99):
        border_pts.append((2, min(h - 1, int(h * fy))))
        border_pts.append((w - 3, min(h - 1, int(h * fy))))
    non_bg_border = sum(1 for x, y in border_pts if not _is_bg(x, y))
    if non_bg_border >= max(4, int(len(border_pts) * 0.25)):
        # Distinguish grey checkerboard / solid non-magenta background
        neutral_pts = 0
        for x, y in border_pts:
            r, g, b, a = px[x, y]
            if a >= 24 and max(r, g, b) - min(r, g, b) < 28:
                neutral_pts += 1
        if neutral_pts >= max(4, int(len(border_pts) * 0.20)):
            issues.append("background is fake grey/white checkerboard or neutral color instead of solid flat #FF00FF magenta")
        else:
            issues.append("background along outer borders is NOT solid flat #FF00FF magenta")

    # 2. Scan vertical & horizontal cell seams for visible divider lines OR bodies cut across seams
    step_y = max(1, h // 180)
    step_x = max(1, w // 220)
    bad_v_seams = 0
    for c in range(1, cols):
        sx = int(round(c * w / cols))
        best_frac = 0.0
        for dx in range(-4, 5):
            xx = max(0, min(w - 1, sx + dx))
            hits = sum(1 for y in range(0, h, step_y) if not _is_bg(xx, y))
            total = len(range(0, h, step_y))
            frac = hits / max(1, total)
            if frac > best_frac:
                best_frac = frac
        if best_frac > 0.38:
            bad_v_seams += 1
    bad_h_seams = 0
    for r_idx in range(1, rows):
        sy = int(round(r_idx * h / rows))
        best_frac = 0.0
        for dy in range(-4, 5):
            yy = max(0, min(h - 1, sy + dy))
            hits = sum(1 for x in range(0, w, step_x) if not _is_bg(x, yy))
            total = len(range(0, w, step_x))
            frac = hits / max(1, total)
            if frac > best_frac:
                best_frac = frac
        if best_frac > 0.38:
            bad_h_seams += 1

    if bad_v_seams or bad_h_seams:
        issues.append(
            f"visible grid divider lines or characters crossing cell seams detected "
            f"({bad_v_seams} vertical, {bad_h_seams} horizontal bad seams)"
        )
    return issues


def clean_magenta_halo(img: Image.Image) -> Image.Image:
    """Edge-only magenta fringe cleanup (within 3px of transparent bg) + tiny stray speck removal.
    Never touches legitimate magenta/pink interiors."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    src = rgba.load()

    # Distance <= 3 mask to transparent background (alpha < 16)
    bg_near = bytearray(w * h)
    for y in range(h):
        for x in range(w):
            if src[x, y][3] < 16:
                continue
            near = False
            for dy in (-3, -2, -1, 0, 1, 2, 3):
                ny = y + dy
                if ny < 0 or ny >= h:
                    near = True
                    break
                for dx in (-3, -2, -1, 0, 1, 2, 3):
                    nx = x + dx
                    if nx < 0 or nx >= w:
                        near = True
                        break
                    if src[nx, ny][3] < 16:
                        near = True
                        break
                if near:
                    break
            if near:
                bg_near[y * w + x] = 1

    out = rgba.copy()
    dst = out.load()
    for y in range(h):
        for x in range(w):
            if not bg_near[y * w + x]:
                continue
            r, g, b, a = src[x, y]
            if not _is_magenta_spill(r, g, b):
                continue
            if a < 190:
                dst[x, y] = (r, g, b, 0)
                continue
            sr = sg = sb = cnt = 0
            for dy in (-3, -2, -1, 0, 1, 2, 3):
                ny = y + dy
                if ny < 0 or ny >= h:
                    continue
                for dx in (-3, -2, -1, 0, 1, 2, 3):
                    nx = x + dx
                    if nx < 0 or nx >= w:
                        continue
                    nr, ng, nb, na = src[nx, ny]
                    if na >= 200 and not _is_magenta_spill(nr, ng, nb):
                        sr += nr
                        sg += ng
                        sb += nb
                        cnt += 1
            if cnt > 0:
                dst[x, y] = (sr // cnt, sg // cnt, sb // cnt, a)
            else:
                dst[x, y] = (r, g, b, 0)
    return remove_tiny_specks(out, max_pixels=24)


def slice_grid(img: Image.Image, cols: int, rows: int, total_frames: Optional[int] = None) -> List[Image.Image]:
    """Slice a uniform cols x rows sheet in left-to-right, top-to-bottom order."""
    w, h = img.size
    cw = w / cols
    ch = h / rows
    frames: List[Image.Image] = []
    limit = total_frames if total_frames is not None else cols * rows
    for idx in range(min(limit, cols * rows)):
        r = idx // cols
        c = idx % cols
        box = (int(round(c * cw)), int(round(r * ch)), int(round((c + 1) * cw)), int(round((r + 1) * ch)))
        frames.append(img.crop(box))
    return frames


def _compute_sequence_scale(
    bboxes: List[Optional[Tuple[int, int, int, int]]],
    cell_w: int,
    baseline_y: int,
    target_height: int,
) -> float:
    heights = [b[3] - b[1] for b in bboxes if b]
    if not heights:
        return 1.0
    heights_sorted = sorted(heights)
    ref_h = heights_sorted[len(heights_sorted) // 2]
    max_w = max((b[2] - b[0]) for b in bboxes if b)
    scale = target_height / max(1, ref_h)
    max_allowed_scale = min((cell_w - 12) / max(1, max_w), (baseline_y - 8) / max(1, max(heights)))
    return min(scale, max_allowed_scale) if max_allowed_scale > 0 else scale


def compute_locked_scale_from_frames(
    frames: List[Image.Image],
    target_height: int = 188,
) -> Tuple[float, int, int]:
    """Compute a fighter's single locked standing scale from their plain idle/ref frames.

    Returns (locked_scale, src_cell_w, src_cell_h). Store this in manifest.json and reuse
    it across ALL moves so crouches/falls never blow up into giants and overhead swords/clubs
    never shrink the fighter.
    """
    if not frames:
        return 1.0, 280, 240
    rgba = [f.convert("RGBA") for f in frames]
    src_w, src_h = rgba[0].size
    bboxes = [f.getbbox() for f in rgba]
    heights = sorted((b[3] - b[1]) for b in bboxes if b)
    if not heights:
        return 1.0, src_w, src_h
    median_h = heights[len(heights) // 2]
    scale = target_height / max(1, median_h)
    return round(scale, 5), src_w, src_h


def _estimate_core_body_span(frame: Image.Image) -> Optional[Tuple[int, int]]:
    """Estimate vertical span of the dense body core (ignoring thin overhead weapons/props).

    Uses rows containing >= 28% of the frame's peak horizontal opaque pixel count, which
    naturally isolates head/torso/legs from thin swords, clubs, rods, or flying sparks.
    """
    rgba = frame.convert("RGBA")
    bbox = rgba.getbbox()
    if not bbox:
        return None
    bx0, by0, bx1, by1 = bbox
    crop = rgba.crop(bbox)
    alpha = crop.getchannel("A")
    cw, ch = crop.size
    raw = alpha.tobytes()
    row_counts = []
    for y in range(ch):
        row = raw[y * cw : (y + 1) * cw]
        row_counts.append(sum(1 for a in row if a > 96))
    peak = max(row_counts, default=0)
    if peak < 4:
        return (by0, by1)
    thresh = max(3, int(peak * 0.28))
    core_rows = [y for y, c in enumerate(row_counts) if c >= thresh]
    if not core_rows:
        return (by0, by1)
    return (by0 + core_rows[0], by0 + core_rows[-1] + 1)


def check_body_scale_drift(
    packed_frames: List[Image.Image],
    expected_body_height: int,
    *,
    is_low_pose: bool = False,
    tolerance: float = 0.20,
) -> Optional[str]:
    """Return a plain-English warning if the fighter's core body grew or shrank noticeably."""
    if expected_body_height <= 0 or not packed_frames:
        return None
    spans = [_estimate_core_body_span(f) for f in packed_frames]
    heights = sorted((s[1] - s[0]) for s in spans if s)
    if not heights:
        return None
    med_h = heights[len(heights) // 2]
    ratio = med_h / max(1, expected_body_height)
    # Crouches, slides, knockdowns & tumbles are legitimately shorter, only flag if blown up giant
    if is_low_pose:
        if ratio > 1.0 + tolerance:
            return f"body looks too large ({ratio:.2f}x expected standing size — check scale)"
        return None
    if ratio > 1.0 + tolerance:
        return f"body looks too large ({ratio:.2f}x expected standing size)"
    if ratio < 1.0 - tolerance - 0.08:
        return f"body looks too small ({ratio:.2f}x expected standing size — possible weapon shrink)"
    return None


def align_and_pack_strip(
    frames: List[Image.Image],
    cell_w: int = 280,
    cell_h: int = 240,
    anchor_x: int = 140,
    baseline_y: int = 224,
    target_height: int = 188,
    flip_x: bool = False,
    fixed_scale: Optional[float] = None,
    src_cell_height: Optional[int] = None,
    preserve_vertical: bool = False,
) -> Tuple[Image.Image, float]:
    """Pack frames into a horizontal strip with locked consistent scale.

    When `fixed_scale` is supplied (from the fighter's plain standing `idle` sheet), every
    move uses that EXACT standing scale instead of re-scaling per strip — so crouches/falls
    never blow up into giants and overhead swords/clubs/rods never shrink the fighter.
    When `preserve_vertical` is True (airborne moves), each frame keeps its natural vertical
    offset inside the source cell instead of gluing its lowest pixel to `baseline_y`.
    """
    if not frames:
        raise ValueError("No frames to pack")
    processed = [ImageOps.mirror(f.convert("RGBA")) if flip_x else f.convert("RGBA") for f in frames]

    bboxes = [f.getbbox() for f in processed]
    heights = [b[3] - b[1] for b in bboxes if b]
    if not heights:
        strip = Image.new("RGBA", (cell_w * len(processed), cell_h), (0, 0, 0, 0))
        return strip, 1.0

    if fixed_scale is not None and fixed_scale > 0:
        scale = float(fixed_scale)
        # Normalize if this sheet's source cell height differs from the locked idle cell height
        cur_src_h = processed[0].size[1]
        if src_cell_height and src_cell_height > 0 and cur_src_h > 0:
            scale *= (src_cell_height / cur_src_h)
    else:
        scale = _compute_sequence_scale(bboxes, cell_w, baseline_y, target_height)

    # For airborne strips, measure the lowest pixel across the whole sequence as a shared ground ref
    seq_max_by = max((b[3] for b in bboxes if b), default=processed[0].size[1])
    src_h_ref = processed[0].size[1]

    strip = Image.new("RGBA", (cell_w * len(processed), cell_h), (0, 0, 0, 0))
    for i, (frame, bbox) in enumerate(zip(processed, bboxes)):
        if not bbox:
            continue
        bx0, by0, bx1, by1 = bbox
        crop = frame.crop(bbox)
        nw = max(1, int(round(crop.width * scale)))
        nh = max(1, int(round(crop.height * scale)))
        resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)

        # Center horizontally by character anchor (preserving horizontal drift slightly would jitter; keep centered)
        dx = i * cell_w + anchor_x - nw // 2
        if preserve_vertical:
            # Keep natural airborne height relative to the sequence's shared lowest baseline
            lift_px = int(round((seq_max_by - by1) * scale))
            if src_h_ref > 0 and lift_px < 0:
                lift_px = 0
            dy = baseline_y - nh - lift_px
        else:
            dy = baseline_y - nh

        # Clamp strictly inside this cell without ever shrinking the fighter
        if nw <= cell_w:
            dx = max(i * cell_w, min((i + 1) * cell_w - nw, dx))
        else:
            dx = i * cell_w + (cell_w - nw) // 2
        if nh <= cell_h:
            dy = max(0, min(cell_h - nh, dy))
        else:
            dy = max(0, cell_h - nh)
        strip.paste(resized, (dx, dy), resized)
    return strip, round(scale, 4)


def estimate_contact_and_hitbox(
    frames: List[Image.Image],
    cell_w: int = 280,
    cell_h: int = 240,
    anchor_x: int = 140,
    baseline_y: int = 224,
    target_height: int = 188,
) -> Dict[str, object]:
    """Zero-API pure-Pillow heuristic finding the frame with widest forward extension
    (assuming fighters face right / East) and returning a rough relative hitbox rect.

    Returns dict:
        {
            "contactFrame": int (1-based index of peak extension frame; 0 if all empty),
            "hitbox": {"x": int, "y": int, "w": int, "h": int},
            "reachPx": int,
        }
    Hitbox coordinates are relative to fighter feet (anchor_x, baseline_y):
    x positive forward (right), y negative upward from baseline.
    """
    if not frames:
        return {"contactFrame": 0, "hitbox": {"x": 0, "y": 0, "w": 0, "h": 0}, "reachPx": 0}

    rgba_frames = [f.convert("RGBA") for f in frames]
    bboxes = [f.getbbox() for f in rgba_frames]
    if not any(bboxes):
        return {"contactFrame": 0, "hitbox": {"x": 0, "y": 0, "w": 0, "h": 0}, "reachPx": 0}

    scale = _compute_sequence_scale(bboxes, cell_w, baseline_y, target_height)

    best_idx = 0
    best_ext = -1.0
    best_width = -1.0
    best_info: Tuple[int, int, int, int, int] = (0, 0, 0, 0, 0)

    for i, (frame, bbox) in enumerate(zip(rgba_frames, bboxes)):
        if not bbox:
            continue
        bx0, by0, bx1, by1 = bbox
        bw = bx1 - bx0
        bh = by1 - by0
        if bw <= 0 or bh <= 0:
            continue

        # Estimate horizontal body mass centroid to distinguish forward limb extension
        # from simply wider idle/crouch poses.
        crop = frame.crop(bbox)
        alpha = crop.getchannel("A")
        raw_alpha = alpha.tobytes()
        sum_x = 0
        sum_a = 0
        cw, ch = crop.size
        # Subsample large frames lightly for speed while staying deterministic
        step = max(1, min(cw, ch) // 64)
        for y in range(0, ch, step):
            row_off = y * cw
            for x in range(0, cw, step):
                a = raw_alpha[row_off + x]
                if a > 32:
                    sum_x += x * a
                    sum_a += a
        core_x = (sum_x / sum_a) if sum_a > 0 else (cw / 2.0)

        # Forward extension measured from centroid to rightmost pixel, weighted with overall width
        forward_ext = (cw - core_x) * scale
        scaled_w = bw * scale
        if (forward_ext > best_ext + 0.5) or (abs(forward_ext - best_ext) <= 0.5 and scaled_w > best_width):
            best_ext = forward_ext
            best_width = scaled_w
            best_idx = i
            best_info = (bx0, by0, bx1, by1, int(round(core_x)))

    bx0, by0, bx1, by1, _core_x = best_info
    bw = max(1, bx1 - bx0)
    bh = max(1, by1 - by0)
    nw = max(1, int(round(bw * scale)))
    nh = max(1, int(round(bh * scale)))

    # Placement inside packed cell matching align_and_pack_strip
    dx = max(0, min(cell_w - nw, anchor_x - nw // 2))
    dy = max(0, min(cell_h - nh, baseline_y - nh))

    # Measure vertical span of the forward-most 28% of the cropped silhouette
    best_crop = rgba_frames[best_idx].crop((bx0, by0, bx1, by1))
    alpha_best = best_crop.getchannel("A")
    scan_x0 = max(0, int(round(bw * 0.72)))
    tip_band = alpha_best.crop((scan_x0, 0, bw, bh)).getbbox()
    if tip_band:
        ty0, ty1 = tip_band[1], tip_band[3]
    else:
        ty0, ty1 = int(round(bh * 0.2)), int(round(bh * 0.6))

    # Convert tip zone into cell coords relative to (anchor_x, baseline_y)
    hit_x_cell = dx + int(round(scan_x0 * scale))
    hit_x_end_cell = dx + nw
    hit_y_cell = dy + int(round(ty0 * scale))
    hit_y_end_cell = dy + int(round(ty1 * scale))

    rel_x = int(hit_x_cell - anchor_x)
    rel_w = max(24, int(hit_x_end_cell - hit_x_cell))
    rel_h = max(28, int(hit_y_end_cell - hit_y_cell))
    # Clamp height to a sensible strike box while preserving center
    if rel_h > int(target_height * 0.75):
        mid_y = (hit_y_cell + hit_y_end_cell) // 2
        rel_h = int(target_height * 0.55)
        hit_y_cell = mid_y - rel_h // 2
    rel_y = int(hit_y_cell - baseline_y)
    reach_px = max(0, int(round(hit_x_end_cell - anchor_x)))

    return {
        "contactFrame": best_idx + 1,
        "hitbox": {"x": rel_x, "y": rel_y, "w": rel_w, "h": rel_h},
        "reachPx": reach_px,
    }


def splice_repaired_frame(
    sheet_img: Image.Image,
    frame_idx_1based: int,
    repaired_frame_img: Image.Image,
    cols: int,
    rows: int,
) -> Image.Image:
    """Cleanly replace a single 1-based cell inside a cols x rows sprite sheet."""
    total_cells = cols * rows
    if cols <= 0 or rows <= 0:
        raise ValueError(f"Invalid grid dimensions: {cols}x{rows}")
    if not (1 <= frame_idx_1based <= total_cells):
        raise ValueError(f"frame_idx_1based={frame_idx_1based} out of range 1..{total_cells}")

    out = sheet_img.convert("RGBA").copy()
    w, h = out.size
    cw = w / cols
    ch = h / rows
    idx = frame_idx_1based - 1
    r = idx // cols
    c = idx % cols
    x0 = int(round(c * cw))
    y0 = int(round(r * ch))
    x1 = int(round((c + 1) * cw))
    y1 = int(round((r + 1) * ch))
    cell_w = max(1, x1 - x0)
    cell_h = max(1, y1 - y0)

    cell = repaired_frame_img.convert("RGBA")
    if cell.size != (cell_w, cell_h):
        cell = cell.resize((cell_w, cell_h), Image.Resampling.LANCZOS)

    # Paste without alpha mask so old cell pixels are completely replaced
    out.paste(cell, (x0, y0))
    return out


def make_portrait(ref_img: Image.Image, size: int = 256) -> Image.Image:
    """Create a clean upper-body square portrait centered on head/shoulders
    with a subtle transparent margin."""
    rgba = ref_img.convert("RGBA")
    bbox = rgba.getbbox()
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    if not bbox:
        return canvas

    bx0, by0, bx1, by1 = bbox
    bh = max(1, by1 - by0)
    # Upper ~48% captures head, neck, shoulders, and upper chest cleanly
    upper_h = max(1, int(round(bh * 0.48)))
    upper_region = rgba.crop((bx0, by0, bx1, min(by1, by0 + upper_h)))
    ubox = upper_region.getbbox()
    if not ubox:
        return canvas
    subject = upper_region.crop(ubox)
    sw, sh = subject.size

    # Keep ~6% transparent margin around the edges
    pad = max(2, int(round(size * 0.06)))
    inner = max(1, size - 2 * pad)
    scale = min(inner / max(1, sw), inner / max(1, sh))
    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))
    resized = subject.resize((nw, nh), Image.Resampling.LANCZOS)

    dx = (size - nw) // 2
    dy = pad + max(0, (inner - nh) // 2)
    canvas.paste(resized, (dx, dy), resized)
    return canvas


def make_stage_thumb(
    stage_img: Image.Image,
    size: Tuple[int, int] = (480, 270),
    out_path: Optional[Path] = None,
    quality: int = 88,
) -> Image.Image:
    """Center-crop and resize a stage image cleanly to a thumbnail RGB image.
    If out_path is supplied, writes a JPEG file."""
    tw, th = size
    rgba = stage_img.convert("RGBA")
    # Composite alpha safely over dark studio slate before JPEG conversion
    bg = Image.new("RGBA", rgba.size, (16, 18, 28, 255))
    bg.alpha_composite(rgba)
    rgb = bg.convert("RGB")
    thumb = ImageOps.fit(rgb, (tw, th), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
    if out_path is not None:
        dest = Path(out_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        thumb.save(dest, format="JPEG", quality=quality, optimize=True)
    return thumb


def compute_seam_score(img: Image.Image, strip_width: int = 4) -> float:
    """Measure average RGB difference between left and right edges of an image.
    0.0 = perfectly seamless horizontal wrap; higher values (up to 255.0) = visible seam."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w < 2 or h < 1:
        return 0.0
    sw = max(1, min(strip_width, w // 2))
    px = rgba.load()

    total_diff = 0.0
    samples = 0
    for y in range(h):
        for offset in range(sw):
            lr, lg, lb, la = px[offset, y]
            rr, rg, rb, ra = px[w - 1 - offset, y]
            if la == 0 and ra == 0:
                samples += 1
                continue
            diff = (abs(lr - rr) + abs(lg - rg) + abs(lb - rb)) / 3.0
            if la != ra:
                diff = max(diff, float(abs(la - ra)))
            total_diff += diff
            samples += 1
    return round(total_diff / max(1, samples), 3)


def _safe_slug(name: str, fallback: str = "prop") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", (name or "").strip()).strip("_-").lower()
    return cleaned or fallback


def pack_destructible_states(
    intact: Image.Image,
    cracked: Image.Image,
    debris: Image.Image,
    out_dir: Path,
    prop_slug: str,
    asset_rel_prefix: Optional[str] = None,
) -> Dict[str, str]:
    """Save 3-state destructible prop WebPs and return a relative manifest dict."""
    dest = Path(out_dir)
    dest.mkdir(parents=True, exist_ok=True)
    slug = _safe_slug(prop_slug)

    save_webp(intact.convert("RGBA"), dest / f"{slug}_intact.webp")
    save_webp(cracked.convert("RGBA"), dest / f"{slug}_cracked.webp")
    save_webp(debris.convert("RGBA"), dest / f"{slug}_debris.webp")

    if asset_rel_prefix is not None:
        prefix = asset_rel_prefix.rstrip("/")
    else:
        repo_root = Path(__file__).resolve().parents[2]
        try:
            prefix = dest.resolve().relative_to(repo_root.resolve()).as_posix()
        except ValueError:
            prefix = dest.name

    return {
        "id": slug,
        "intactSrc": f"{prefix}/{slug}_intact.webp",
        "crackedSrc": f"{prefix}/{slug}_cracked.webp",
        "debrisSrc": f"{prefix}/{slug}_debris.webp",
    }


def apply_flip_to_strip(strip_path: Path, cell_w: int, cell_h: int, frames: int) -> Path:
    """Horizontally mirror every frame cell in place while preserving frame order."""
    path = Path(strip_path)
    img = Image.open(path).convert("RGBA")
    out = img.copy()
    max_frames = min(int(frames), max(0, img.width // max(1, cell_w)))
    for i in range(max_frames):
        x0 = i * cell_w
        box = (x0, 0, x0 + cell_w, min(cell_h, img.height))
        cell = img.crop(box)
        out.paste(ImageOps.mirror(cell), (x0, 0))

    tmp = path.with_suffix(path.suffix + ".tmp")
    ext = path.suffix.lower()
    if ext == ".webp":
        out.save(tmp, format="WEBP", quality=89, alpha_quality=98, method=6)
    elif ext in (".jpg", ".jpeg"):
        out.convert("RGB").save(tmp, format="JPEG", quality=92)
    else:
        out.save(tmp, format="PNG")
    tmp.replace(path)
    return path


def save_webp(img: Image.Image, out_path: Path, quality: int = 89, alpha_quality: int = 98) -> None:
    dest = Path(out_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    img.save(dest, format="WEBP", quality=quality, alpha_quality=alpha_quality, method=6)


def update_manifest(
    fighter_dir: Path,
    fighter_id: str,
    target_height: int,
    anim_key: str,
    webp_rel_src: str,
    frames: int,
    fps: int,
    loop: bool,
    scale_applied: float,
    cell_w: int = 280,
    cell_h: int = 240,
    anchor_x: int = 140,
    baseline_y: int = 224,
    contact_frame: Optional[int] = None,
    hitbox_hint: Optional[Dict[str, int]] = None,
    tier: Optional[str] = None,
    qa_score: Optional[int] = None,
    portrait: Optional[str] = None,
    vn_portraits: Optional[Dict[str, str]] = None,
    cut_in: Optional[str] = None,
    fx_sheets: Optional[Dict[str, object]] = None,
    locked_scale: Optional[float] = None,
    idle_cell_height: Optional[int] = None,
    expected_body_height: Optional[int] = None,
    scale_warning: Optional[str] = None,
) -> Path:
    dest_dir = Path(fighter_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = dest_dir / "manifest.json"
    if manifest_path.exists():
        manifest: Dict[str, object] = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        manifest = {
            "id": fighter_id,
            "portrait": portrait or f"assets/fighters/{fighter_id}/portrait.png",
            "targetHeight": target_height,
            "cellWidth": cell_w,
            "cellHeight": cell_h,
            "anchorX": anchor_x,
            "baselineY": baseline_y,
            "animations": {},
        }

    if portrait is not None:
        manifest["portrait"] = portrait
    if locked_scale is not None and locked_scale > 0:
        manifest["lockedScale"] = round(float(locked_scale), 5)
    if idle_cell_height is not None and idle_cell_height > 0:
        manifest["idleCellHeight"] = int(idle_cell_height)
    if expected_body_height is not None and expected_body_height > 0:
        manifest["expectedBodyHeight"] = int(expected_body_height)
    if vn_portraits is not None:
        existing_vn = manifest.get("vnPortraits")
        if isinstance(existing_vn, dict):
            existing_vn.update(vn_portraits)
        else:
            manifest["vnPortraits"] = dict(vn_portraits)
    if cut_in is not None:
        manifest["cutIn"] = cut_in
    if fx_sheets is not None:
        existing_fx = manifest.get("fxSheets")
        if isinstance(existing_fx, dict):
            existing_fx.update(fx_sheets)
        else:
            manifest["fxSheets"] = dict(fx_sheets)

    anims = manifest.setdefault("animations", {})
    assert isinstance(anims, dict)
    prev_entry = anims.get(anim_key)
    entry: Dict[str, object] = dict(prev_entry) if isinstance(prev_entry, dict) else {}
    entry.update({
        "src": webp_rel_src,
        "frames": frames,
        "cellWidth": cell_w,
        "cellHeight": cell_h,
        "anchorX": anchor_x,
        "baselineY": baseline_y,
        "fps": fps,
        "loop": loop,
        "scaleApplied": scale_applied,
    })
    if contact_frame is not None:
        entry["contactFrame"] = int(contact_frame)
    if hitbox_hint is not None:
        entry["hitboxHint"] = dict(hitbox_hint)
    if tier is not None:
        entry["tier"] = str(tier)
    if qa_score is not None:
        entry["qaScore"] = int(qa_score)
    if scale_warning:
        entry["scaleWarning"] = str(scale_warning)
    anims[anim_key] = entry

    tmp_path = manifest_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(manifest_path)
    return manifest_path
