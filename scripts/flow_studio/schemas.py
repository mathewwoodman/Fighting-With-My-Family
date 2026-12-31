"""Zero-dependency dataclasses and strict JSON schema validators for Flow Studio v2.

All validators and formatters produce strictly JSON-serializable dicts carrying
``schemaVersion == "2.0"`` and raise ``ValueError`` with clear field-level
messages on invalid input.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple, Union

from .catalog import (
    DEFAULT_ART_STYLE,
    DESTRUCTIBLE_STATES,
    FIGHTER_AGE_OPTIONS,
    FIGHTER_MOVES,
    WIDE_STAGE_PRESETS,
)

SCHEMA_VERSION = "2.0"

VALID_TIERS: Tuple[str, ...] = ("likeness", "volume")
VALID_JOB_KINDS: Tuple[str, ...] = (
    "fighter",
    "ultimate",
    "stage",
    "vfx-pack",
    "vfx",
    "portrait",
    "vn",
    "cutin",
    "ingest",
    "apply-review",
    "scaffold",
    "dashboard",
    "status",
    "repair",
    "postprocess",
)
VALID_JOB_STATUSES: Tuple[str, ...] = (
    "ok",
    "error",
    "needs_review",
    "dry_run",
    "partial",
    "skipped",
    "budget_stopped",
)
VALID_REVIEW_DECISIONS: Tuple[str, ...] = ("pending", "approved", "rejected")
VALID_AMBIENT_VARIANTS: Tuple[str, ...] = ("bystander_strip", "town_crier", "mg_loop", "dunham_mg", "stage_loop")

_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _require_mapping(data: Any, label: str) -> Mapping[str, Any]:
    if not isinstance(data, Mapping):
        raise ValueError(f"{label} must be a JSON object/dict, got {type(data).__name__}.")
    return data


def _require_slug(value: Any, field_name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field_name} must be a non-empty string.")
    norm = value.strip().lower()
    if not _SLUG_RE.match(norm):
        raise ValueError(
            f"{field_name} ({value!r}) must match ^[a-z0-9][a-z0-9_-]{{0,63}}$."
        )
    return norm


def _require_nonempty_str(value: Any, field_name: str, default: Optional[str] = None) -> str:
    if value is None and default is not None:
        return default
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field_name} must be a non-empty string.")
    return value.strip()


def _optional_str(value: Any, field_name: str, default: str = "") -> str:
    if value is None:
        return default
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string, got {type(value).__name__}.")
    return value.strip()


def _require_bool(value: Any, field_name: str, default: Optional[bool] = None) -> bool:
    if value is None and default is not None:
        return default
    if not isinstance(value, bool):
        raise ValueError(f"{field_name} must be a boolean, got {type(value).__name__}.")
    return value


def _require_int(
    value: Any,
    field_name: str,
    *,
    min_value: Optional[int] = None,
    max_value: Optional[int] = None,
    default: Optional[int] = None,
) -> int:
    if value is None and default is not None:
        value = default
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{field_name} must be an integer, got {type(value).__name__}.")
    if min_value is not None and value < min_value:
        raise ValueError(f"{field_name} must be >= {min_value}, got {value}.")
    if max_value is not None and value > max_value:
        raise ValueError(f"{field_name} must be <= {max_value}, got {value}.")
    return value


def _require_float(
    value: Any,
    field_name: str,
    *,
    min_value: Optional[float] = None,
    max_value: Optional[float] = None,
    default: Optional[float] = None,
) -> float:
    if value is None and default is not None:
        value = default
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field_name} must be a number, got {type(value).__name__}.")
    out = float(value)
    if not math.isfinite(out):
        raise ValueError(f"{field_name} must be a finite number, got {value!r}.")
    if min_value is not None and out < min_value:
        raise ValueError(f"{field_name} must be >= {min_value}, got {out}.")
    if max_value is not None and out > max_value:
        raise ValueError(f"{field_name} must be <= {max_value}, got {out}.")
    return out


def _require_hex(value: Any, field_name: str, default: str) -> str:
    if value is None or (isinstance(value, str) and not value.strip()):
        return default
    if not isinstance(value, str) or not _HEX_RE.match(value.strip()):
        raise ValueError(f"{field_name} ({value!r}) must be a 6-digit hex color like '#f59e0b'.")
    return value.strip().lower()


def _require_tier(value: Any, field_name: str, default: str = "volume") -> str:
    if value is None:
        return default
    if not isinstance(value, str) or value.strip().lower() not in VALID_TIERS:
        raise ValueError(f"{field_name} ({value!r}) must be one of {VALID_TIERS}.")
    return value.strip().lower()


def _to_json_safe(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"Non-finite float {value!r} cannot be serialized to strict JSON.")
        return value
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, Mapping):
        return {str(k): _to_json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_to_json_safe(v) for v in value]
    if hasattr(value, "__dataclass_fields__"):
        return _to_json_safe(asdict(value))
    raise ValueError(f"Unsupported non-JSON-serializable type: {type(value).__name__}.")


def _assert_strict_json(payload: Dict[str, Any]) -> Dict[str, Any]:
    json.dumps(payload, allow_nan=False)
    return payload


def _normalize_hitbox(value: Any, field_name: str) -> Optional[Dict[str, int]]:
    if value is None:
        return None
    m = _require_mapping(value, field_name)
    return {
        "x": _require_int(m.get("x"), f"{field_name}.x"),
        "y": _require_int(m.get("y"), f"{field_name}.y"),
        "w": _require_int(m.get("w"), f"{field_name}.w", min_value=1),
        "h": _require_int(m.get("h"), f"{field_name}.h", min_value=1),
    }


def _normalize_bad_frames(value: Any, field_name: str) -> List[int]:
    if value is None:
        return []
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"{field_name} must be a list of 1-based positive integers.")
    seen = set()
    out: List[int] = []
    for i, item in enumerate(value):
        idx = _require_int(item, f"{field_name}[{i}]", min_value=1, max_value=64)
        if idx not in seen:
            seen.add(idx)
            out.append(idx)
    return sorted(out)


# ---------------------------------------------------------------------------
# Dataclasses
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class FighterMoveSpec:
    key: str
    title: str
    frames: int = 12
    fps: int = 14
    loop: bool = False
    combat: bool = False
    core: bool = False
    tier: str = "volume"
    direction: str = "East (Right)"
    action: str = ""


@dataclass(frozen=True)
class FighterSpec:
    schemaVersion: str
    id: str
    name: str
    age: str = "adult"
    style: str = DEFAULT_ART_STYLE
    targetHeight: int = 188
    photo: str = ""
    refSprite: str = ""
    notes: str = ""
    coreOnly: bool = False
    moves: List[str] = field(default_factory=list)
    includePortraits: bool = True
    includeVn: bool = False
    includeCutin: bool = False
    includeFx: bool = False
    fxProps: List[Dict[str, Any]] = field(default_factory=list)
    maxRetries: int = 2
    maxCellRepairs: int = 2
    accent: str = "#f59e0b"
    archetype: str = "all-rounder"
    maxHp: int = 1000
    quotes: List[str] = field(default_factory=list)


@dataclass(frozen=True)
class StageLayerSpec:
    role: str
    src: str = ""
    parallax: float = 1.0
    needsChroma: bool = True


@dataclass(frozen=True)
class AmbientCrowdSpec:
    name: str
    variant: str = "bystander_strip"
    frames: int = 8
    action: str = ""
    tier: str = "volume"


@dataclass(frozen=True)
class ReactionPropSpec:
    id: str
    name: str
    x: int = 640
    reactionHint: str = "rattles and bounces briefly on heavy slams without breaking"
    tier: str = "volume"


@dataclass(frozen=True)
class DestructiblePropSpec:
    id: str
    name: str
    x: int = 640
    w: int = 96
    h: int = 96
    hp: int = 2
    states: Tuple[str, ...] = DESTRUCTIBLE_STATES
    tier: str = "volume"


@dataclass(frozen=True)
class StageSpec:
    schemaVersion: str
    id: str
    name: str
    subtitle: str
    preset: str
    prompt: str
    ambient: str
    style: str
    worldWidth: int
    floorY: int
    centerX: int
    stageLeft: int
    stageRight: int
    baseZoom: float
    aspectRatio: str
    accent: str
    seamThreshold: float
    layers: List[StageLayerSpec] = field(default_factory=list)
    ambientCrowds: List[AmbientCrowdSpec] = field(default_factory=list)
    reactionProps: List[ReactionPropSpec] = field(default_factory=list)
    destructibles: List[DestructiblePropSpec] = field(default_factory=list)


@dataclass(frozen=True)
class ReviewOverrideEntry:
    decision: str = "pending"
    flipX: bool = False
    anchorXOffset: int = 0
    baselineYOffset: int = 0
    fpsOverride: Optional[int] = None
    loopOverride: Optional[bool] = None
    badFrames: List[int] = field(default_factory=list)
    contactFrameOverride: Optional[int] = None
    hitboxOverride: Optional[Dict[str, int]] = None
    tierOverride: Optional[str] = None
    note: str = ""


@dataclass(frozen=True)
class ReviewOverrides:
    schemaVersion: str
    targetId: str
    updatedAt: str
    overrides: Dict[str, ReviewOverrideEntry] = field(default_factory=dict)


@dataclass(frozen=True)
class JobResult:
    schemaVersion: str
    jobId: str
    kind: str
    status: str
    targetId: str
    outputs: Dict[str, Any] = field(default_factory=dict)
    qaSummary: Dict[str, Any] = field(default_factory=dict)
    budget: Dict[str, Any] = field(default_factory=dict)
    warnings: List[str] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    metadata: Dict[str, Any] = field(default_factory=dict)
    startedAt: str = ""
    finishedAt: str = ""
    durationSec: float = 0.0


# ---------------------------------------------------------------------------
# Validators & Formatters
# ---------------------------------------------------------------------------

def validate_fighter_spec(data: Mapping[str, Any]) -> Dict[str, Any]:
    """Validate and normalize a fighter generation spec to schema v2.0 JSON dict."""
    raw = _require_mapping(data, "fighter_spec")
    fighter_id = _require_slug(raw.get("id"), "id")
    name = _require_nonempty_str(raw.get("name"), "name")
    age = _optional_str(raw.get("age"), "age", default="adult").lower()
    if age not in FIGHTER_AGE_OPTIONS:
        raise ValueError(f"age ({age!r}) must be one of {sorted(FIGHTER_AGE_OPTIONS.keys())}.")

    default_h = int(FIGHTER_AGE_OPTIONS[age]["targetHeight"])
    target_height = _require_int(raw.get("targetHeight"), "targetHeight", min_value=64, max_value=320, default=default_h)
    style = _optional_str(raw.get("style"), "style", default=DEFAULT_ART_STYLE) or DEFAULT_ART_STYLE
    core_only = _require_bool(raw.get("coreOnly"), "coreOnly", default=False)

    valid_move_keys = {str(m["key"]) for m in FIGHTER_MOVES}
    raw_moves = raw.get("moves")
    moves: List[str] = []
    if raw_moves is not None:
        if not isinstance(raw_moves, (list, tuple)):
            raise ValueError("moves must be a list of move key strings.")
        seen = set()
        for i, m in enumerate(raw_moves):
            mk = _require_nonempty_str(m, f"moves[{i}]")
            if mk not in valid_move_keys and not mk.startswith(("fx_", "shark", "super")):
                raise ValueError(f"moves[{i}] ({mk!r}) is not a known FIGHTER_MOVES key (or fx_/shark/super custom key).")
            if mk not in seen:
                seen.add(mk)
                moves.append(mk)

    raw_fx = raw.get("fxProps") or []
    if not isinstance(raw_fx, (list, tuple)):
        raise ValueError("fxProps must be a list of prop/FX objects.")
    fx_props: List[Dict[str, Any]] = []
    for i, item in enumerate(raw_fx):
        fm = _require_mapping(item, f"fxProps[{i}]")
        fx_props.append({
            "key": _require_nonempty_str(fm.get("key"), f"fxProps[{i}].key"),
            "action": _optional_str(fm.get("action"), f"fxProps[{i}].action", default=""),
            "frames": _require_int(fm.get("frames"), f"fxProps[{i}].frames", min_value=1, max_value=16, default=12),
            "fps": _require_int(fm.get("fps"), f"fxProps[{i}].fps", min_value=1, max_value=60, default=16),
            "loop": _require_bool(fm.get("loop"), f"fxProps[{i}].loop", default=False),
            "tier": _require_tier(fm.get("tier"), f"fxProps[{i}].tier", default="volume"),
        })

    raw_quotes = raw.get("quotes") or []
    if not isinstance(raw_quotes, (list, tuple)):
        raise ValueError("quotes must be a list of strings.")
    quotes = [_require_nonempty_str(q, f"quotes[{i}]") for i, q in enumerate(raw_quotes)]

    spec = FighterSpec(
        schemaVersion=SCHEMA_VERSION,
        id=fighter_id,
        name=name,
        age=age,
        style=style,
        targetHeight=target_height,
        photo=_optional_str(raw.get("photo"), "photo", default=""),
        refSprite=_optional_str(raw.get("refSprite"), "refSprite", default=""),
        notes=_optional_str(raw.get("notes"), "notes", default=""),
        coreOnly=core_only,
        moves=moves,
        includePortraits=_require_bool(raw.get("includePortraits"), "includePortraits", default=True),
        includeVn=_require_bool(raw.get("includeVn"), "includeVn", default=False),
        includeCutin=_require_bool(raw.get("includeCutin"), "includeCutin", default=False),
        includeFx=_require_bool(raw.get("includeFx"), "includeFx", default=bool(fx_props)),
        fxProps=fx_props,
        maxRetries=_require_int(raw.get("maxRetries"), "maxRetries", min_value=0, max_value=6, default=2),
        maxCellRepairs=_require_int(raw.get("maxCellRepairs"), "maxCellRepairs", min_value=0, max_value=6, default=2),
        accent=_require_hex(raw.get("accent"), "accent", default="#f59e0b"),
        archetype=_optional_str(raw.get("archetype"), "archetype", default="all-rounder") or "all-rounder",
        maxHp=_require_int(raw.get("maxHp"), "maxHp", min_value=100, max_value=5000, default=1000),
        quotes=quotes,
    )
    return _assert_strict_json(asdict(spec))


def validate_stage_spec(data: Mapping[str, Any]) -> Dict[str, Any]:
    """Validate and normalize a stage generation spec to schema v2.0 JSON dict."""
    raw = _require_mapping(data, "stage_spec")
    stage_id = _require_slug(raw.get("id"), "id")
    preset = _optional_str(raw.get("preset"), "preset", default="custom").lower()
    if preset not in WIDE_STAGE_PRESETS:
        raise ValueError(f"preset ({preset!r}) must be one of {sorted(WIDE_STAGE_PRESETS.keys())}.")
    p = WIDE_STAGE_PRESETS[preset]

    world_width = _require_int(raw.get("worldWidth"), "worldWidth", min_value=1280, max_value=12000, default=int(p["worldWidth"]))
    floor_y = _require_int(raw.get("floorY"), "floorY", min_value=200, max_value=1200, default=int(p["floorY"]))
    center_x = _require_int(raw.get("centerX"), "centerX", min_value=0, max_value=world_width, default=world_width // 2)
    stage_left = _require_int(raw.get("stageLeft"), "stageLeft", min_value=0, max_value=world_width, default=min(int(p["stageLeft"]), world_width // 3))
    stage_right = _require_int(raw.get("stageRight"), "stageRight", min_value=0, max_value=world_width, default=min(int(p["stageRight"]), world_width))
    if stage_left >= stage_right:
        raise ValueError(f"stageLeft ({stage_left}) must be strictly less than stageRight ({stage_right}).")

    layers: List[StageLayerSpec] = []
    raw_layers = raw.get("layers") or []
    if not isinstance(raw_layers, (list, tuple)):
        raise ValueError("layers must be a list of layer objects.")
    for i, item in enumerate(raw_layers):
        lm = _require_mapping(item, f"layers[{i}]")
        layers.append(StageLayerSpec(
            role=_require_nonempty_str(lm.get("role"), f"layers[{i}].role"),
            src=_optional_str(lm.get("src"), f"layers[{i}].src", default=""),
            parallax=_require_float(lm.get("parallax"), f"layers[{i}].parallax", min_value=0.0, max_value=3.0, default=1.0),
            needsChroma=_require_bool(lm.get("needsChroma"), f"layers[{i}].needsChroma", default=True),
        ))

    ambient_crowds: List[AmbientCrowdSpec] = []
    raw_crowds = raw.get("ambientCrowds") or []
    if not isinstance(raw_crowds, (list, tuple)):
        raise ValueError("ambientCrowds must be a list of ambient crowd objects.")
    for i, item in enumerate(raw_crowds):
        cm = _require_mapping(item, f"ambientCrowds[{i}]")
        variant = _optional_str(cm.get("variant"), f"ambientCrowds[{i}].variant", default="bystander_strip")
        if variant not in VALID_AMBIENT_VARIANTS:
            raise ValueError(f"ambientCrowds[{i}].variant ({variant!r}) must be one of {VALID_AMBIENT_VARIANTS}.")
        ambient_crowds.append(AmbientCrowdSpec(
            name=_require_nonempty_str(cm.get("name"), f"ambientCrowds[{i}].name"),
            variant=variant,
            frames=_require_int(cm.get("frames"), f"ambientCrowds[{i}].frames", min_value=1, max_value=16, default=8),
            action=_optional_str(cm.get("action"), f"ambientCrowds[{i}].action", default=""),
            tier=_require_tier(cm.get("tier"), f"ambientCrowds[{i}].tier", default="volume"),
        ))

    reaction_props: List[ReactionPropSpec] = []
    raw_rx = raw.get("reactionProps") or []
    if not isinstance(raw_rx, (list, tuple)):
        raise ValueError("reactionProps must be a list of reaction prop objects.")
    for i, item in enumerate(raw_rx):
        rm = _require_mapping(item, f"reactionProps[{i}]")
        reaction_props.append(ReactionPropSpec(
            id=_require_slug(rm.get("id"), f"reactionProps[{i}].id"),
            name=_require_nonempty_str(rm.get("name"), f"reactionProps[{i}].name"),
            x=_require_int(rm.get("x"), f"reactionProps[{i}].x", min_value=0, max_value=world_width, default=center_x),
            reactionHint=_optional_str(
                rm.get("reactionHint"),
                f"reactionProps[{i}].reactionHint",
                default="rattles and bounces briefly on heavy slams without breaking",
            ),
            tier=_require_tier(rm.get("tier"), f"reactionProps[{i}].tier", default="volume"),
        ))

    destructibles: List[DestructiblePropSpec] = []
    raw_dest = raw.get("destructibles") or []
    if not isinstance(raw_dest, (list, tuple)):
        raise ValueError("destructibles must be a list of destructible prop objects.")
    for i, item in enumerate(raw_dest):
        if isinstance(item, str):
            d_id = _require_slug(item, f"destructibles[{i}]")
            destructibles.append(DestructiblePropSpec(id=d_id, name=d_id.replace("_", " ").title(), x=center_x))
            continue
        dm = _require_mapping(item, f"destructibles[{i}]")
        raw_states = dm.get("states")
        if raw_states is None:
            states: Tuple[str, ...] = DESTRUCTIBLE_STATES
        else:
            if not isinstance(raw_states, (list, tuple)) or not raw_states:
                raise ValueError(f"destructibles[{i}].states must be a non-empty list.")
            norm_states = tuple(str(s).strip().lower() for s in raw_states)
            for s in norm_states:
                if s not in DESTRUCTIBLE_STATES:
                    raise ValueError(f"destructibles[{i}].states contains invalid state {s!r}; allowed: {DESTRUCTIBLE_STATES}.")
            states = norm_states
        destructibles.append(DestructiblePropSpec(
            id=_require_slug(dm.get("id"), f"destructibles[{i}].id"),
            name=_require_nonempty_str(dm.get("name"), f"destructibles[{i}].name"),
            x=_require_int(dm.get("x"), f"destructibles[{i}].x", min_value=0, max_value=world_width, default=center_x),
            w=_require_int(dm.get("w"), f"destructibles[{i}].w", min_value=16, max_value=512, default=96),
            h=_require_int(dm.get("h"), f"destructibles[{i}].h", min_value=16, max_value=512, default=96),
            hp=_require_int(dm.get("hp"), f"destructibles[{i}].hp", min_value=1, max_value=10, default=2),
            states=states,
            tier=_require_tier(dm.get("tier"), f"destructibles[{i}].tier", default="volume"),
        ))

    spec = StageSpec(
        schemaVersion=SCHEMA_VERSION,
        id=stage_id,
        name=_optional_str(raw.get("name"), "name", default=str(p["name"])) or str(p["name"]),
        subtitle=_optional_str(raw.get("subtitle"), "subtitle", default=str(p["subtitle"])) or str(p["subtitle"]),
        preset=preset,
        prompt=_optional_str(raw.get("prompt"), "prompt", default=str(p["defaultPrompt"])) or str(p["defaultPrompt"]),
        ambient=_optional_str(raw.get("ambient"), "ambient", default=str(p["defaultAmbient"])) or str(p["defaultAmbient"]),
        style=_optional_str(raw.get("style"), "style", default=DEFAULT_ART_STYLE) or DEFAULT_ART_STYLE,
        worldWidth=world_width,
        floorY=floor_y,
        centerX=center_x,
        stageLeft=stage_left,
        stageRight=stage_right,
        baseZoom=_require_float(raw.get("baseZoom"), "baseZoom", min_value=0.3, max_value=2.0, default=float(p.get("baseZoom", 1.0))),
        aspectRatio=_optional_str(raw.get("aspectRatio"), "aspectRatio", default="21:9") or "21:9",
        accent=_require_hex(raw.get("accent"), "accent", default=str(p.get("accent", "#f59e0b"))),
        seamThreshold=_require_float(raw.get("seamThreshold"), "seamThreshold", min_value=0.0, max_value=255.0, default=28.0),
        layers=layers,
        ambientCrowds=ambient_crowds,
        reactionProps=reaction_props,
        destructibles=destructibles,
    )
    out = asdict(spec)
    # Convert tuple states to lists for clean strict JSON representation.
    for d in out["destructibles"]:
        d["states"] = list(d["states"])
    return _assert_strict_json(out)


def validate_review_overrides(data: Mapping[str, Any]) -> Dict[str, Any]:
    """Validate phone-dashboard exported ``review_overrides.json`` to schema v2.0."""
    raw = _require_mapping(data, "review_overrides")
    if "overrides" in raw:
        target_id = _optional_str(raw.get("targetId"), "targetId", default="unknown") or "unknown"
        updated_at = _optional_str(raw.get("updatedAt"), "updatedAt", default=_utc_now_iso()) or _utc_now_iso()
        entries_map = _require_mapping(raw["overrides"], "overrides")
    else:
        target_id = "unknown"
        updated_at = _utc_now_iso()
        entries_map = raw

    normalized_entries: Dict[str, ReviewOverrideEntry] = {}
    for asset_key, entry_raw in entries_map.items():
        if not isinstance(asset_key, str) or not asset_key.strip():
            raise ValueError(f"Override key must be a non-empty string, got {asset_key!r}.")
        em = _require_mapping(entry_raw, f"overrides.{asset_key}")

        # Derive decision gracefully from explicit decision or approved/rejected booleans.
        decision_raw = em.get("decision")
        if decision_raw is not None:
            decision = str(decision_raw).strip().lower()
            if decision not in VALID_REVIEW_DECISIONS:
                raise ValueError(f"overrides.{asset_key}.decision ({decision_raw!r}) must be one of {VALID_REVIEW_DECISIONS}.")
        elif em.get("rejected") is True:
            decision = "rejected"
        elif em.get("approved") is True:
            decision = "approved"
        else:
            decision = "pending"

        fps_override = (
            None
            if em.get("fpsOverride") is None
            else _require_int(em.get("fpsOverride"), f"overrides.{asset_key}.fpsOverride", min_value=1, max_value=60)
        )
        loop_override = (
            None
            if em.get("loopOverride") is None
            else _require_bool(em.get("loopOverride"), f"overrides.{asset_key}.loopOverride")
        )
        contact_override = (
            None
            if em.get("contactFrameOverride") is None
            else _require_int(em.get("contactFrameOverride"), f"overrides.{asset_key}.contactFrameOverride", min_value=0, max_value=63)
        )
        tier_override = (
            None
            if em.get("tierOverride") is None
            else _require_tier(em.get("tierOverride"), f"overrides.{asset_key}.tierOverride")
        )

        # Accept both anchorXOffset/baselineYOffset and dashboard shorthand dx/dy or anchorX/baselineY deltas.
        ax_off = em.get("anchorXOffset", em.get("dx", 0))
        by_off = em.get("baselineYOffset", em.get("dy", 0))

        normalized_entries[asset_key.strip()] = ReviewOverrideEntry(
            decision=decision,
            flipX=_require_bool(em.get("flipX"), f"overrides.{asset_key}.flipX", default=False),
            anchorXOffset=_require_int(ax_off, f"overrides.{asset_key}.anchorXOffset", min_value=-240, max_value=240, default=0),
            baselineYOffset=_require_int(by_off, f"overrides.{asset_key}.baselineYOffset", min_value=-240, max_value=240, default=0),
            fpsOverride=fps_override,
            loopOverride=loop_override,
            badFrames=_normalize_bad_frames(em.get("badFrames"), f"overrides.{asset_key}.badFrames"),
            contactFrameOverride=contact_override,
            hitboxOverride=_normalize_hitbox(em.get("hitboxOverride"), f"overrides.{asset_key}.hitboxOverride"),
            tierOverride=tier_override,
            note=_optional_str(em.get("note"), f"overrides.{asset_key}.note", default=""),
        )

    out = ReviewOverrides(
        schemaVersion=SCHEMA_VERSION,
        targetId=target_id,
        updatedAt=updated_at,
        overrides=normalized_entries,
    )
    return _assert_strict_json(asdict(out))


def format_job_result(
    *,
    kind: str,
    status: str,
    target_id: str,
    job_id: Optional[str] = None,
    outputs: Optional[Mapping[str, Any]] = None,
    qa_summary: Optional[Mapping[str, Any]] = None,
    budget: Optional[Mapping[str, Any]] = None,
    warnings: Optional[Sequence[str]] = None,
    errors: Optional[Sequence[str]] = None,
    metadata: Optional[Mapping[str, Any]] = None,
    started_at: Optional[str] = None,
    finished_at: Optional[str] = None,
    duration_sec: float = 0.0,
) -> Dict[str, Any]:
    """Produce a strictly JSON-serializable job result envelope (schema v2.0)."""
    norm_kind = _require_nonempty_str(kind, "kind").lower()
    if norm_kind not in VALID_JOB_KINDS:
        raise ValueError(f"kind ({kind!r}) must be one of {VALID_JOB_KINDS}.")
    norm_status = _require_nonempty_str(status, "status").lower()
    if norm_status not in VALID_JOB_STATUSES:
        raise ValueError(f"status ({status!r}) must be one of {VALID_JOB_STATUSES}.")
    norm_target = _require_nonempty_str(target_id, "target_id")
    now_iso = _utc_now_iso()
    jid = (job_id or f"{norm_kind}:{norm_target}:{now_iso}").strip()

    res = JobResult(
        schemaVersion=SCHEMA_VERSION,
        jobId=jid,
        kind=norm_kind,
        status=norm_status,
        targetId=norm_target,
        outputs=_to_json_safe(dict(outputs or {})),
        qaSummary=_to_json_safe(dict(qa_summary or {})),
        budget=_to_json_safe(dict(budget or {})),
        warnings=[str(w) for w in (warnings or [])],
        errors=[str(e) for e in (errors or [])],
        metadata=_to_json_safe(dict(metadata or {})),
        startedAt=(started_at or now_iso),
        finishedAt=(finished_at or now_iso),
        durationSec=round(_require_float(duration_sec, "duration_sec", min_value=0.0, default=0.0), 3),
    )
    return _assert_strict_json(asdict(res))


__all__ = [
    "SCHEMA_VERSION",
    "VALID_TIERS",
    "VALID_JOB_KINDS",
    "VALID_JOB_STATUSES",
    "VALID_REVIEW_DECISIONS",
    "VALID_AMBIENT_VARIANTS",
    "FighterMoveSpec",
    "FighterSpec",
    "StageLayerSpec",
    "AmbientCrowdSpec",
    "ReactionPropSpec",
    "DestructiblePropSpec",
    "StageSpec",
    "ReviewOverrideEntry",
    "ReviewOverrides",
    "JobResult",
    "validate_fighter_spec",
    "validate_stage_spec",
    "validate_review_overrides",
    "format_job_result",
]
