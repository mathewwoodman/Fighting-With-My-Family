"""Non-destructive js/data.js snippet scaffolder for Flow Studio v2.

Emits clean copy/paste JavaScript object entries matching FIGHTERS and STAGES
in js/data.js. NEVER modifies js/data.js directly."""

from __future__ import annotations

import json
import re
from typing import Dict, List, Optional


_ARCHETYPE_DEFAULTS: Dict[str, Dict[str, object]] = {
    "bruiser": {
        "maxHp": 1090,
        "walkForwardSpeed": 285,
        "walkBackSpeed": 225,
        "jumpVel": -875,
        "jumpSpeedX": 300,
        "stats": {"power": 9, "speed": 6, "range": 8, "defense": 9},
    },
    "all-rounder": {
        "maxHp": 1000,
        "walkForwardSpeed": 310,
        "walkBackSpeed": 245,
        "jumpVel": -910,
        "jumpSpeedX": 330,
        "stats": {"power": 7, "speed": 7, "range": 7, "defense": 7},
    },
    "nimble": {
        "maxHp": 965,
        "walkForwardSpeed": 335,
        "walkBackSpeed": 265,
        "jumpVel": -945,
        "jumpSpeedX": 355,
        "stats": {"power": 6, "speed": 9, "range": 6, "defense": 6},
    },
    "wonderkid": {
        "maxHp": 915,
        "walkForwardSpeed": 355,
        "walkBackSpeed": 280,
        "jumpVel": -970,
        "jumpSpeedX": 370,
        "stats": {"power": 5, "speed": 10, "range": 5, "defense": 5},
    },
}


def _js_val(value: object, indent: int = 0) -> str:
    """Format a Python primitive/list/dict as clean indented JS literal (JSON-safe)."""
    pad = "  " * indent
    next_pad = "  " * (indent + 1)
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        if not value:
            return "[]"
        if all(isinstance(v, (str, int, float, bool)) or v is None for v in value) and len(value) <= 6:
            inline = ", ".join(_js_val(v) for v in value)
            if len(inline) <= 72:
                return f"[{inline}]"
        items = [f"{next_pad}{_js_val(v, indent + 1)}," for v in value]
        return "[\n" + "\n".join(items) + f"\n{pad}]"
    if isinstance(value, dict):
        if not value:
            return "{}"
        # Keep tiny flat dicts (like hitbox/stats) on one line for readability
        if (
            len(value) <= 5
            and all(isinstance(v, (int, float, bool, str)) or v is None for v in value.values())
            and all(re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", str(k)) for k in value.keys())
        ):
            inline = ", ".join(f"{k}: {_js_val(v)}" for k, v in value.items())
            if len(inline) <= 68:
                return f"{{ {inline} }}"
        lines: List[str] = []
        for k, v in value.items():
            key_str = str(k) if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", str(k)) else json.dumps(str(k))
            lines.append(f"{next_pad}{key_str}: {_js_val(v, indent + 1)},")
        return "{\n" + "\n".join(lines) + f"\n{pad}}}"
    return json.dumps(str(value), ensure_ascii=False)


def _slug_id(raw: str, fallback: str = "new_fighter") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", (raw or "").strip()).strip("_-").lower()
    return cleaned or fallback


def build_fighter_data_snippet(spec_or_manifest: Dict[str, object]) -> str:
    """Produce a copy/paste JS entry matching FIGHTERS in js/data.js.

    Accepts either a fighter manifest.json dict or a richer spec dict (optionally
    containing a nested ``manifest`` key). Never modifies js/data.js on disk.
    """
    manifest = spec_or_manifest.get("manifest")
    if not isinstance(manifest, dict):
        manifest = spec_or_manifest

    fid = _slug_id(str(spec_or_manifest.get("id") or manifest.get("id") or "new_fighter"))
    raw_name = str(spec_or_manifest.get("name") or manifest.get("name") or fid.replace("_", " "))
    name = raw_name.upper()

    archetype = str(spec_or_manifest.get("archetype") or "all-rounder").strip().lower()
    defaults = _ARCHETYPE_DEFAULTS.get(archetype, _ARCHETYPE_DEFAULTS["all-rounder"])

    max_hp = int(spec_or_manifest.get("maxHp", defaults["maxHp"]))
    stats = spec_or_manifest.get("stats")
    if not isinstance(stats, dict):
        stats = dict(defaults["stats"])  # type: ignore[arg-type]

    portrait_src = str(
        spec_or_manifest.get("portraitSrc")
        or manifest.get("portrait")
        or f"assets/fighters/{fid}/portrait.png"
    )
    manifest_src = str(
        spec_or_manifest.get("manifestSrc")
        or f"assets/fighters/{fid}/manifest.json"
    )

    vn_portraits = spec_or_manifest.get("vnPortraits")
    if not isinstance(vn_portraits, dict):
        vn_portraits = manifest.get("vnPortraits") if isinstance(manifest.get("vnPortraits"), dict) else {}

    cut_in = spec_or_manifest.get("cutIn") or manifest.get("cutIn") or None

    anims = manifest.get("animations") if isinstance(manifest.get("animations"), dict) else {}

    def _hitbox_for(anim_key: str, fallback: Dict[str, int]) -> Dict[str, int]:
        meta = anims.get(anim_key)
        if isinstance(meta, dict) and isinstance(meta.get("hitboxHint"), dict):
            hint = meta["hitboxHint"]
            return {
                "x": int(hint.get("x", fallback["x"])),
                "y": int(hint.get("y", fallback["y"])),
                "w": int(hint.get("w", fallback["w"])),
                "h": int(hint.get("h", fallback["h"])),
            }
        return dict(fallback)

    def _contact_comment(anim_key: str) -> Optional[int]:
        meta = anims.get(anim_key)
        if isinstance(meta, dict) and isinstance(meta.get("contactFrame"), int):
            return int(meta["contactFrame"])
        return None

    moves_stub: Dict[str, object] = {}
    if isinstance(spec_or_manifest.get("moves"), dict) and spec_or_manifest["moves"]:
        moves_stub = dict(spec_or_manifest["moves"])  # type: ignore[arg-type]
    else:
        s1: Dict[str, object] = {
            "id": f"{fid}Special1",
            "name": "SIGNATURE MOVE",
            "anim": "special1",
            "type": "attack",
            "height": "mid",
            "startup": 12,
            "active": 8,
            "recovery": 20,
            "damage": 120,
            "chip": 10,
            "hitstun": 28,
            "blockstun": 15,
            "hitstop": 8,
            "pushback": 32,
            "knockback": 280,
            "knockdown": True,
            "meterGain": 14,
            "guardDmg": 20,
            "hitbox": _hitbox_for("special1", {"x": 36, "y": -180, "w": 150, "h": 90}),
            "spark": "heavy",
            "sound": "punchHeavy",
            "canCancelInto": ["super"],
        }
        c1 = _contact_comment("special1")
        if c1 is not None:
            s1["contactFrameHint"] = c1

        s2: Dict[str, object] = {
            "id": f"{fid}Special2",
            "name": "RUSH STRIKE",
            "anim": "special2",
            "type": "attack",
            "height": "mid",
            "startup": 11,
            "active": 10,
            "recovery": 22,
            "damage": 105,
            "chip": 9,
            "hitstun": 26,
            "blockstun": 14,
            "hitstop": 7,
            "pushback": 30,
            "knockback": 320,
            "lungeX": 300,
            "meterGain": 12,
            "guardDmg": 16,
            "hitbox": _hitbox_for("special2", {"x": 32, "y": -170, "w": 145, "h": 88}),
            "spark": "heavy",
            "sound": "kickHeavy",
            "canCancelInto": ["super"],
        }
        c2 = _contact_comment("special2")
        if c2 is not None:
            s2["contactFrameHint"] = c2

        sup: Dict[str, object] = {
            "id": f"{fid}Super",
            "name": "FAMILY FINISHER",
            "anim": "super_1",
            "superSequence": ["super_1", "super_2", "super_3", "super_4"],
            "type": "multiSuper",
            "superKind": f"{fid}Super",
            "height": "mid",
            "startup": 16,
            "active": 90,
            "recovery": 24,
            "damage": 40,
            "finalDamage": 85,
            "chip": 8,
            "hitstun": 36,
            "blockstun": 16,
            "hitstop": 4,
            "pushback": 18,
            "knockback": 140,
            "finalKnockback": 560,
            "finalLaunchY": -520,
            "knockdown": True,
            "meterGain": 0,
            "guardDmg": 10,
            "hitbox": _hitbox_for("super_1", {"x": -40, "y": -260, "w": 260, "h": 220}),
            "spark": "heavy",
            "sound": "punchHeavy",
            "canCancelInto": [],
            "uninterruptible": True,
        }
        moves_stub = {"special1": s1, "special2": s2, "super": sup}

    move_list = spec_or_manifest.get("moveList")
    if not isinstance(move_list, list) or not move_list:
        move_list = [
            {"name": "Signature Move", "input": "S1 / QCB+P", "desc": "TODO: tune startup & hitbox"},
            {"name": "Rush Strike", "input": "S2 / QCF+P", "desc": "TODO: forward lunge attack"},
            {"name": "Family Finisher", "input": "SUPER (100%)", "desc": "TODO: multi-hit super sequence"},
        ]

    quotes = spec_or_manifest.get("victoryQuotes")
    if not isinstance(quotes, list) or not quotes:
        quotes = [
            f'"Best two out of three — {raw_name} takes this one."',
            '"Rematch whenever you\'re ready."',
        ]

    entry: Dict[str, object] = {
        "id": fid,
        "name": name,
        "epithet": str(spec_or_manifest.get("epithet") or "Family Contender"),
        "tagline": str(spec_or_manifest.get("tagline") or "Ready for a fair rematch."),
        "archetype": archetype,
        "color": str(spec_or_manifest.get("color") or "#38bdf8"),
        "accent": str(spec_or_manifest.get("accent") or "#bae6fd"),
        "secondary": str(spec_or_manifest.get("secondary") or "#f59e0b"),
        "maxHp": max_hp,
        "walkForwardSpeed": int(spec_or_manifest.get("walkForwardSpeed", defaults["walkForwardSpeed"])),
        "walkBackSpeed": int(spec_or_manifest.get("walkBackSpeed", defaults["walkBackSpeed"])),
        "jumpVel": int(spec_or_manifest.get("jumpVel", defaults["jumpVel"])),
        "jumpSpeedX": int(spec_or_manifest.get("jumpSpeedX", defaults["jumpSpeedX"])),
        "stats": stats,
        "portraitSrc": portrait_src,
        "manifestSrc": manifest_src,
    }
    if vn_portraits:
        entry["vnPortraits"] = dict(vn_portraits)
    if cut_in:
        entry["cutIn"] = str(cut_in)
    entry["homeStage"] = str(spec_or_manifest.get("homeStage") or "dunham_croft")
    entry["victoryQuotes"] = quotes
    entry["moveList"] = move_list
    entry["moves"] = moves_stub

    header = (
        f"// Scaffolded fighter entry for '{fid}' (paste into FIGHTERS in js/data.js).\n"
        "// Note: hitboxHint values from image_ops are cell-space estimates relative to feet —\n"
        "// multiply by GAME_CONFIG.drawScale (~1.82) when fine-tuning in js/data.js."
    )
    return f"{header}\n{_js_val(entry, indent=1)},"


def build_stage_data_snippet(stage_meta: Dict[str, object]) -> str:
    """Produce a copy/paste JS entry matching STAGES in js/data.js.

    Never modifies js/data.js directly.
    """
    sid = _slug_id(str(stage_meta.get("id") or "custom_stage"), fallback="custom_stage")
    name = str(stage_meta.get("name") or sid.replace("_", " ")).upper()
    subtitle = str(stage_meta.get("subtitle") or "Family Showdown")
    world_w = int(stage_meta.get("worldWidth") or 5760)
    center_x = int(stage_meta.get("centerX") or (world_w // 2))
    stage_left = int(stage_meta.get("stageLeft") or max(120, int(world_w * 0.1)))
    stage_right = int(stage_meta.get("stageRight") or min(world_w - 120, int(world_w * 0.9)))
    floor_y = int(stage_meta.get("floorY") or 650)

    thumb = str(stage_meta.get("thumb") or f"assets/stages/{sid}/thumb.jpg")
    src = str(stage_meta.get("src") or thumb)
    music = str(stage_meta.get("music") or f"assets/music/{sid}.mp3")

    layers_raw = stage_meta.get("layers")
    layers: Dict[str, object] = {}
    if isinstance(layers_raw, dict) and layers_raw:
        # Normalize single-string layer paths into arrays where STAGES expects arrays
        for key in ("bg", "far", "mg", "fg"):
            if key in layers_raw:
                val = layers_raw[key]
                layers[key] = [val] if isinstance(val, str) else val
        for key, val in layers_raw.items():
            if key not in layers:
                layers[key] = val
    else:
        layers = {
            "bg": [f"assets/stages/{sid}/sky.webp"],
            "bgParallax": 0.1,
            "far": [f"assets/stages/{sid}/far-silhouette.webp"],
            "farParallax": 0.3,
            "mg": [f"assets/stages/{sid}/midground-crowd.webp"],
            "fg": [f"assets/stages/{sid}/foreground.webp"],
            "fgParallax": 1.2,
        }

    destructibles = stage_meta.get("destructibles")
    if not isinstance(destructibles, list):
        destructibles = []

    reaction_props = stage_meta.get("reactionProps")
    if not isinstance(reaction_props, list):
        reaction_props = []

    entry: Dict[str, object] = {
        "id": sid,
        "name": name,
        "subtitle": subtitle,
        "src": src,
        "thumb": thumb,
        "music": music,
        "worldWidth": world_w,
        "centerX": center_x,
        "stageLeft": stage_left,
        "stageRight": stage_right,
        "floorY": floor_y,
        "accent": str(stage_meta.get("accent") or "#f59e0b"),
        "shadowColor": str(stage_meta.get("shadowColor") or "rgba(18, 22, 34, 0.38)"),
        "ambient": str(stage_meta.get("ambient") or "confetti"),
        "parallax": bool(stage_meta.get("parallax", True)),
        "layers": layers,
        "destructibles": destructibles,
        "reactionProps": reaction_props,
    }

    comment_lines = [f"// Scaffolded stage entry for '{sid}' (paste into STAGES in js/data.js)."]
    if "seamScore" in stage_meta:
        comment_lines.append(f"// Seam score (left vs right edge RGB diff): {stage_meta['seamScore']} (0 = seamless)")
    return "\n".join(comment_lines) + "\n" + _js_val(entry, indent=1) + ","
