"""Resumable atomic job-state tracking for Flow Studio pipelines.

Persists per-item progress to `job_state.json` inside the output directory
using temp-file + `os.replace` so interrupted runs can resume cleanly without
corrupting state or redoing completed assets.
"""

from __future__ import annotations

import json
import os
import tempfile
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Union

SCHEMA_VERSION = "2.0"
DEFAULT_STATE_FILENAME = "job_state.json"
VALID_STATUSES = ("pending", "done", "failed", "needs_review", "skipped")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _make_item_entry(
    item_id: str,
    *,
    kind: str = "asset",
    tier: str = "volume",
    status: str = "pending",
    model_used: str = "",
    attempts: int = 0,
    repair_attempts: int = 0,
    qa_score: Optional[float] = None,
    issues: Optional[List[str]] = None,
    output_path: str = "",
    metadata: Optional[Mapping[str, Any]] = None,
    updated_at: Optional[str] = None,
    error: str = "",
) -> Dict[str, Any]:
    if status not in VALID_STATUSES:
        raise ValueError(f"Invalid job item status {status!r}; expected one of {VALID_STATUSES}")
    return {
        "id": str(item_id),
        "kind": str(kind),
        "tier": str(tier),
        "status": str(status),
        "model_used": str(model_used or ""),
        "attempts": max(0, int(attempts)),
        "repair_attempts": max(0, int(repair_attempts)),
        "qa_score": float(qa_score) if qa_score is not None else None,
        "issues": [str(x) for x in (issues or [])],
        "output_path": str(output_path or ""),
        "metadata": dict(metadata or {}),
        "updated_at": updated_at or _utc_now_iso(),
        "error": str(error or ""),
    }


def _atomic_write_json(path: Path, payload: Mapping[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


class JobState:
    """Tracks resumable per-item generation & QA state stored in `job_state.json`."""

    def __init__(
        self,
        out_dir: Union[str, Path],
        *,
        job_id: str = "",
        job_type: str = "",
        items: Optional[Dict[str, Dict[str, Any]]] = None,
        budget: Optional[Mapping[str, Any]] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        created_at: Optional[str] = None,
        updated_at: Optional[str] = None,
        state_filename: str = DEFAULT_STATE_FILENAME,
    ) -> None:
        self.out_dir = Path(out_dir)
        self.state_path = self.out_dir / state_filename
        self.job_id = str(job_id)
        self.job_type = str(job_type)
        self.items: Dict[str, Dict[str, Any]] = items if items is not None else {}
        self.budget: Dict[str, Any] = dict(budget or {})
        self.metadata: Dict[str, Any] = dict(metadata or {})
        now = _utc_now_iso()
        self.created_at = created_at or now
        self.updated_at = updated_at or now

    @classmethod
    def load_or_create(
        cls,
        out_dir: Union[str, Path],
        *,
        job_id: str = "",
        job_type: str = "",
        items: Optional[Iterable[Mapping[str, Any]]] = None,
        budget: Optional[Mapping[str, Any]] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        state_filename: str = DEFAULT_STATE_FILENAME,
        auto_save: bool = True,
    ) -> "JobState":
        """Load existing `job_state.json` or initialize a new one.

        If `items` are passed, any item ID not yet recorded is added as `pending`
        without overwriting existing progress.
        """
        out_path = Path(out_dir)
        state_file = out_path / state_filename

        if state_file.exists():
            raw = json.loads(state_file.read_text(encoding="utf-8"))
            raw_items = raw.get("items") or []
            parsed_items: Dict[str, Dict[str, Any]] = {}
            if isinstance(raw_items, list):
                for entry in raw_items:
                    if isinstance(entry, dict) and entry.get("id"):
                        parsed_items[str(entry["id"])] = _make_item_entry(
                            str(entry["id"]),
                            kind=str(entry.get("kind", "asset")),
                            tier=str(entry.get("tier", "volume")),
                            status=str(entry.get("status", "pending")),
                            model_used=str(entry.get("model_used", "")),
                            attempts=int(entry.get("attempts", 0) or 0),
                            repair_attempts=int(entry.get("repair_attempts", 0) or 0),
                            qa_score=entry.get("qa_score"),
                            issues=list(entry.get("issues") or []),
                            output_path=str(entry.get("output_path", "")),
                            metadata=entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {},
                            updated_at=entry.get("updated_at"),
                            error=str(entry.get("error", "")),
                        )
            elif isinstance(raw_items, dict):
                for item_id, entry in raw_items.items():
                    if isinstance(entry, dict):
                        parsed_items[str(item_id)] = _make_item_entry(
                            str(item_id),
                            kind=str(entry.get("kind", "asset")),
                            tier=str(entry.get("tier", "volume")),
                            status=str(entry.get("status", "pending")),
                            model_used=str(entry.get("model_used", "")),
                            attempts=int(entry.get("attempts", 0) or 0),
                            repair_attempts=int(entry.get("repair_attempts", 0) or 0),
                            qa_score=entry.get("qa_score"),
                            issues=list(entry.get("issues") or []),
                            output_path=str(entry.get("output_path", "")),
                            metadata=entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {},
                            updated_at=entry.get("updated_at"),
                            error=str(entry.get("error", "")),
                        )

            state = cls(
                out_path,
                job_id=job_id or str(raw.get("job_id", "")),
                job_type=job_type or str(raw.get("job_type", "")),
                items=parsed_items,
                budget=budget if budget is not None else raw.get("budget"),
                metadata={**(raw.get("metadata") or {}), **(metadata or {})},
                created_at=raw.get("created_at"),
                updated_at=raw.get("updated_at"),
                state_filename=state_filename,
            )
        else:
            state = cls(
                out_path,
                job_id=job_id or out_path.name,
                job_type=job_type,
                items={},
                budget=budget,
                metadata=metadata,
                state_filename=state_filename,
            )

        changed = not state_file.exists()
        for entry in items or []:
            item_id = str(entry.get("id") or entry.get("key") or "")
            if not item_id:
                continue
            if item_id not in state.items:
                state.items[item_id] = _make_item_entry(
                    item_id,
                    kind=str(entry.get("kind", "asset")),
                    tier=str(entry.get("tier", "volume")),
                    status=str(entry.get("status", "pending")),
                    metadata=entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {},
                )
                changed = True

        if auto_save and changed:
            state.save()
        return state

    def _ensure_entry(
        self,
        item_id: str,
        *,
        kind: Optional[str] = None,
        tier: Optional[str] = None,
    ) -> Dict[str, Any]:
        key = str(item_id)
        entry = self.items.get(key)
        if entry is None:
            entry = _make_item_entry(key, kind=kind or "asset", tier=tier or "volume")
            self.items[key] = entry
        else:
            if kind is not None:
                entry["kind"] = str(kind)
            if tier is not None:
                entry["tier"] = str(tier)
        return entry

    def ensure_item(
        self,
        item_id: str,
        *,
        kind: str = "asset",
        tier: str = "volume",
        metadata: Optional[Mapping[str, Any]] = None,
    ) -> Dict[str, Any]:
        key = str(item_id)
        if key not in self.items:
            self.items[key] = _make_item_entry(key, kind=kind, tier=tier, metadata=metadata)
        elif metadata:
            self.items[key]["metadata"].update(dict(metadata))
        return deepcopy(self.items[key])

    def get_item(self, item_id: str) -> Optional[Dict[str, Any]]:
        entry = self.items.get(str(item_id))
        return deepcopy(entry) if entry is not None else None

    def mark_done(
        self,
        item_id: str,
        *,
        output_path: str = "",
        model_used: str = "",
        qa_score: Optional[float] = None,
        issues: Optional[List[str]] = None,
        attempts: Optional[int] = None,
        repair_attempts: Optional[int] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        kind: Optional[str] = None,
        tier: Optional[str] = None,
        auto_save: bool = True,
    ) -> Dict[str, Any]:
        entry = self._ensure_entry(item_id, kind=kind, tier=tier)
        entry["status"] = "done"
        entry["error"] = ""
        if output_path:
            entry["output_path"] = str(output_path)
        if model_used:
            entry["model_used"] = str(model_used)
        if qa_score is not None:
            entry["qa_score"] = float(qa_score)
        if issues is not None:
            entry["issues"] = [str(x) for x in issues]
        if attempts is not None:
            entry["attempts"] = max(0, int(attempts))
        if repair_attempts is not None:
            entry["repair_attempts"] = max(0, int(repair_attempts))
        if metadata:
            entry["metadata"].update(dict(metadata))
        now = _utc_now_iso()
        entry["updated_at"] = now
        self.updated_at = now
        if auto_save:
            self.save()
        return deepcopy(entry)

    def mark_failed(
        self,
        item_id: str,
        *,
        error: str = "",
        model_used: str = "",
        qa_score: Optional[float] = None,
        issues: Optional[List[str]] = None,
        attempts: Optional[int] = None,
        repair_attempts: Optional[int] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        kind: Optional[str] = None,
        tier: Optional[str] = None,
        auto_save: bool = True,
    ) -> Dict[str, Any]:
        entry = self._ensure_entry(item_id, kind=kind, tier=tier)
        entry["status"] = "failed"
        entry["error"] = str(error or "")
        if model_used:
            entry["model_used"] = str(model_used)
        if qa_score is not None:
            entry["qa_score"] = float(qa_score)
        if issues is not None:
            entry["issues"] = [str(x) for x in issues]
        if attempts is not None:
            entry["attempts"] = max(0, int(attempts))
        if repair_attempts is not None:
            entry["repair_attempts"] = max(0, int(repair_attempts))
        if metadata:
            entry["metadata"].update(dict(metadata))
        now = _utc_now_iso()
        entry["updated_at"] = now
        self.updated_at = now
        if auto_save:
            self.save()
        return deepcopy(entry)

    def mark_needs_review(
        self,
        item_id: str,
        *,
        output_path: str = "",
        model_used: str = "",
        qa_score: Optional[float] = None,
        issues: Optional[List[str]] = None,
        attempts: Optional[int] = None,
        repair_attempts: Optional[int] = None,
        error: str = "",
        metadata: Optional[Mapping[str, Any]] = None,
        kind: Optional[str] = None,
        tier: Optional[str] = None,
        auto_save: bool = True,
    ) -> Dict[str, Any]:
        entry = self._ensure_entry(item_id, kind=kind, tier=tier)
        entry["status"] = "needs_review"
        if output_path:
            entry["output_path"] = str(output_path)
        if model_used:
            entry["model_used"] = str(model_used)
        if qa_score is not None:
            entry["qa_score"] = float(qa_score)
        if issues is not None:
            entry["issues"] = [str(x) for x in issues]
        if attempts is not None:
            entry["attempts"] = max(0, int(attempts))
        if repair_attempts is not None:
            entry["repair_attempts"] = max(0, int(repair_attempts))
        if error:
            entry["error"] = str(error)
        if metadata:
            entry["metadata"].update(dict(metadata))
        now = _utc_now_iso()
        entry["updated_at"] = now
        self.updated_at = now
        if auto_save:
            self.save()
        return deepcopy(entry)

    def mark_skipped(
        self,
        item_id: str,
        *,
        reason: str = "",
        output_path: str = "",
        metadata: Optional[Mapping[str, Any]] = None,
        kind: Optional[str] = None,
        tier: Optional[str] = None,
        auto_save: bool = True,
    ) -> Dict[str, Any]:
        entry = self._ensure_entry(item_id, kind=kind, tier=tier)
        entry["status"] = "skipped"
        if output_path:
            entry["output_path"] = str(output_path)
        if reason:
            entry["error"] = str(reason)
        if metadata:
            entry["metadata"].update(dict(metadata))
        now = _utc_now_iso()
        entry["updated_at"] = now
        self.updated_at = now
        if auto_save:
            self.save()
        return deepcopy(entry)

    def reset_item(
        self,
        item_id: str,
        *,
        keep_metadata: bool = True,
        clear_output: bool = False,
        auto_save: bool = True,
    ) -> Dict[str, Any]:
        entry = self._ensure_entry(item_id)
        entry["status"] = "pending"
        entry["error"] = ""
        entry["issues"] = []
        entry["qa_score"] = None
        entry["model_used"] = ""
        entry["attempts"] = 0
        entry["repair_attempts"] = 0
        if clear_output:
            entry["output_path"] = ""
        if not keep_metadata:
            entry["metadata"] = {}
        now = _utc_now_iso()
        entry["updated_at"] = now
        self.updated_at = now
        if auto_save:
            self.save()
        return deepcopy(entry)

    def update_budget(self, budget_summary: Mapping[str, Any], *, auto_save: bool = True) -> None:
        self.budget = dict(budget_summary)
        self.updated_at = _utc_now_iso()
        if auto_save:
            self.save()

    def pending_items(
        self,
        *,
        include_failed: bool = True,
        include_needs_review: bool = False,
    ) -> List[Dict[str, Any]]:
        want = {"pending"}
        if include_failed:
            want.add("failed")
        if include_needs_review:
            want.add("needs_review")
        return [deepcopy(entry) for entry in self.items.values() if entry["status"] in want]

    def summary_dict(self) -> Dict[str, Any]:
        counts_by_status = {status: 0 for status in VALID_STATUSES}
        counts_by_tier: Dict[str, int] = {}
        items_list: List[Dict[str, Any]] = []
        for entry in self.items.values():
            st = entry["status"]
            counts_by_status[st] = counts_by_status.get(st, 0) + 1
            tr = entry["tier"]
            counts_by_tier[tr] = counts_by_tier.get(tr, 0) + 1
            items_list.append(deepcopy(entry))

        return {
            "schema_version": SCHEMA_VERSION,
            "job_id": self.job_id,
            "job_type": self.job_type,
            "out_dir": str(self.out_dir),
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "total_items": len(items_list),
            "counts_by_status": counts_by_status,
            "counts_by_tier": counts_by_tier,
            "budget": deepcopy(self.budget),
            "metadata": deepcopy(self.metadata),
            "items": items_list,
        }

    def save(self) -> Path:
        self.updated_at = _utc_now_iso()
        _atomic_write_json(self.state_path, self.summary_dict())
        return self.state_path
