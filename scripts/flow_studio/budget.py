"""Budget guard and cost estimator for Flow Studio API calls.

Tracks per-tier call counts (`likeness`, `volume`, `qa`), enforces hard caps
before paid image requests are dispatched, and produces JSON-serializable
pre-run cost estimates with clearly labelled approximate unit costs.
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, Mapping, Optional, Union

VALID_TIERS = ("likeness", "volume", "qa")
IMAGE_TIERS = ("likeness", "volume")

# Approximate configurable unit costs (USD per request) for planning only.
# Dec 2026 Gemini API Standard rates (1K output; Batch API is 50% cheaper at $0.0168).
DEFAULT_UNIT_COSTS_USD: Dict[str, float] = {
    "likeness": 0.0336,  # Gemini Nano Banana 3 (1K image output; 2K is $0.0504, 4K is $0.113)
    "volume": 0.0336,    # Gemini Nano Banana 2.1 (1K image output; Batch is $0.0168)
    "qa": 0.002,         # approx. Gemini 3.5 Flash-Lite vision/JSON review request
}

COST_ESTIMATE_NOTE = (
    "Approximate planning estimate using Dec 2026 Standard 1K rates ($0.0336/image on both Nano Banana 2.1 and 3; "
    "input/thinking tokens add a small fraction; Batch API is half price). "
    "Actual charges depend on Google AI Studio pricing, resolution, and token usage."
)


def _normalize_unit_costs(unit_costs: Optional[Mapping[str, float]] = None) -> Dict[str, float]:
    costs = dict(DEFAULT_UNIT_COSTS_USD)
    if unit_costs:
        for tier, value in unit_costs.items():
            key = str(tier).strip().lower()
            if key in costs:
                costs[key] = max(0.0, float(value))
    return costs


def _normalize_tier(tier: str) -> str:
    norm = str(tier or "volume").strip().lower()
    if norm not in VALID_TIERS:
        raise ValueError(f"Unknown budget tier {tier!r}; expected one of {VALID_TIERS}")
    return norm


class BudgetExceededError(RuntimeError):
    """Raised before a paid call is dispatched when a budget guard limit is hit."""

    def __init__(
        self,
        message: str,
        *,
        tier: str,
        limit_kind: str,
        limit: Optional[int],
        likeness_calls: int,
        volume_calls: int,
        qa_calls: int,
        estimated_cost_usd: float,
        model: str = "",
    ) -> None:
        super().__init__(message)
        self.message = message
        self.tier = tier
        self.limit_kind = limit_kind
        self.limit = limit
        self.likeness_calls = likeness_calls
        self.volume_calls = volume_calls
        self.qa_calls = qa_calls
        self.total_image_calls = likeness_calls + volume_calls
        self.estimated_cost_usd = round(float(estimated_cost_usd), 4)
        self.model = model

    def to_dict(self) -> Dict[str, Any]:
        return {
            "error": "budget_exceeded",
            "message": self.message,
            "tier": self.tier,
            "limit_kind": self.limit_kind,
            "limit": self.limit,
            "model": self.model,
            "counts": {
                "likeness_calls": self.likeness_calls,
                "volume_calls": self.volume_calls,
                "qa_calls": self.qa_calls,
                "total_image_calls": self.total_image_calls,
            },
            "estimated_cost_usd": self.estimated_cost_usd,
        }


class BudgetGuard:
    """Tracks API usage across tiers and stops execution before exceeding caps."""

    def __init__(
        self,
        max_calls: Optional[int] = None,
        max_likeness_calls: Optional[int] = None,
        dry_run: bool = False,
        unit_costs: Optional[Mapping[str, float]] = None,
        likeness_calls: int = 0,
        volume_calls: int = 0,
        qa_calls: int = 0,
    ) -> None:
        if max_calls is not None and max_calls < 0:
            raise ValueError("max_calls must be >= 0 or None")
        if max_likeness_calls is not None and max_likeness_calls < 0:
            raise ValueError("max_likeness_calls must be >= 0 or None")
        self.max_calls = max_calls
        self.max_likeness_calls = max_likeness_calls
        self.dry_run = bool(dry_run)
        self.unit_costs = _normalize_unit_costs(unit_costs)
        self.likeness_calls = max(0, int(likeness_calls))
        self.volume_calls = max(0, int(volume_calls))
        self.qa_calls = max(0, int(qa_calls))

    @property
    def total_image_calls(self) -> int:
        return self.likeness_calls + self.volume_calls

    @property
    def total_calls(self) -> int:
        return self.likeness_calls + self.volume_calls + self.qa_calls

    @property
    def estimated_cost_usd(self) -> float:
        raw = (
            self.likeness_calls * self.unit_costs["likeness"]
            + self.volume_calls * self.unit_costs["volume"]
            + self.qa_calls * self.unit_costs["qa"]
        )
        return round(raw, 4)

    def _raise_exceeded(self, message: str, tier: str, limit_kind: str, limit: Optional[int], model: str) -> None:
        raise BudgetExceededError(
            message,
            tier=tier,
            limit_kind=limit_kind,
            limit=limit,
            likeness_calls=self.likeness_calls,
            volume_calls=self.volume_calls,
            qa_calls=self.qa_calls,
            estimated_cost_usd=self.estimated_cost_usd,
            model=model,
        )

    def check_call(self, tier: str, model: str = "") -> None:
        """Verify numeric call limits before a paid image call (does not mutate counts)."""
        norm_tier = _normalize_tier(tier)
        if norm_tier not in IMAGE_TIERS:
            return
        if self.max_calls is not None and self.total_image_calls >= self.max_calls:
            self._raise_exceeded(
                f"Budget limit reached: max_calls={self.max_calls} "
                f"(used {self.total_image_calls} image calls: "
                f"{self.likeness_calls} likeness, {self.volume_calls} volume, {self.qa_calls} qa).",
                tier=norm_tier,
                limit_kind="max_calls",
                limit=self.max_calls,
                model=model,
            )
        if (
            norm_tier == "likeness"
            and self.max_likeness_calls is not None
            and self.likeness_calls >= self.max_likeness_calls
        ):
            self._raise_exceeded(
                f"Likeness budget limit reached: max_likeness_calls={self.max_likeness_calls} "
                f"(used {self.likeness_calls} likeness, {self.volume_calls} volume, {self.qa_calls} qa).",
                tier=norm_tier,
                limit_kind="max_likeness_calls",
                limit=self.max_likeness_calls,
                model=model,
            )

    def assert_live_call_allowed(self, tier: str, model: str = "") -> None:
        """Enforce both dry-run protection and numeric caps before a network request."""
        norm_tier = _normalize_tier(tier)
        if self.dry_run:
            self._raise_exceeded(
                f"Dry-run guard blocked live '{norm_tier}' call"
                + (f" to {model}" if model else "")
                + ".",
                tier=norm_tier,
                limit_kind="dry_run",
                limit=0,
                model=model,
            )
        self.check_call(norm_tier, model=model)

    def record_call(self, tier: str, count: int = 1) -> None:
        """Increment call counter for a dispatched call."""
        norm_tier = _normalize_tier(tier)
        n = int(count)
        if n < 0:
            raise ValueError("count must be >= 0")
        if norm_tier == "likeness":
            self.likeness_calls += n
        elif norm_tier == "volume":
            self.volume_calls += n
        else:
            self.qa_calls += n

    def consume(self, tier: str, model: str = "") -> None:
        """Check budget limits and record a single call atomically."""
        self.assert_live_call_allowed(tier, model=model)
        self.record_call(tier, 1)

    def summary_dict(self) -> Dict[str, Any]:
        return {
            "likeness_calls": self.likeness_calls,
            "volume_calls": self.volume_calls,
            "qa_calls": self.qa_calls,
            "total_image_calls": self.total_image_calls,
            "total_calls": self.total_calls,
            "max_calls": self.max_calls,
            "max_likeness_calls": self.max_likeness_calls,
            "dry_run": self.dry_run,
            "unit_costs_usd": dict(self.unit_costs),
            "estimated_cost_usd": self.estimated_cost_usd,
            "cost_note": COST_ESTIMATE_NOTE,
        }

    @classmethod
    def from_summary_dict(
        cls,
        data: Optional[Mapping[str, Any]],
        *,
        max_calls: Optional[int] = None,
        max_likeness_calls: Optional[int] = None,
        dry_run: bool = False,
        unit_costs: Optional[Mapping[str, float]] = None,
    ) -> "BudgetGuard":
        """Restore call counters from a saved summary dict (e.g. job_state.json)."""
        src = data or {}
        return cls(
            max_calls=max_calls,
            max_likeness_calls=max_likeness_calls,
            dry_run=dry_run,
            unit_costs=unit_costs or src.get("unit_costs_usd"),
            likeness_calls=int(src.get("likeness_calls", 0) or 0),
            volume_calls=int(src.get("volume_calls", 0) or 0),
            qa_calls=int(src.get("qa_calls", 0) or 0),
        )


def estimate_plan(
    items: Iterable[Union[Mapping[str, Any], str]],
    *,
    max_retries: int = 2,
    include_qa: bool = True,
    max_cell_repairs: int = 0,
    unit_costs: Optional[Mapping[str, float]] = None,
) -> Dict[str, Any]:
    """Estimate call counts and approximate USD cost for a planned batch of items.

    Each item may be a tier string (``"likeness"``, ``"volume"``, ``"qa"``) or a
    mapping supporting optional keys: ``tier``, ``retries``, ``qa``,
    ``max_cell_repairs``, and ``escalate_on_final_retry``.
    """
    costs = _normalize_unit_costs(unit_costs)
    default_retries = max(0, int(max_retries))
    default_repairs = max(0, int(max_cell_repairs))

    counts_by_tier: Dict[str, int] = {"likeness": 0, "volume": 0, "qa": 0}
    base: Dict[str, int] = {"likeness": 0, "volume": 0, "qa": 0}
    worst: Dict[str, int] = {"likeness": 0, "volume": 0, "qa": 0}
    item_count = 0

    for entry in items:
        item_count += 1
        if isinstance(entry, str):
            tier = _normalize_tier(entry)
            retries = default_retries
            use_qa = include_qa and tier in IMAGE_TIERS
            repairs = default_repairs if use_qa else 0
            escalate = True
        else:
            tier = _normalize_tier(str(entry.get("tier", "volume")))
            retries = max(0, int(entry.get("retries", default_retries)))
            use_qa = bool(entry.get("qa", include_qa)) and tier in IMAGE_TIERS
            repairs = max(0, int(entry.get("max_cell_repairs", default_repairs))) if use_qa else 0
            escalate = bool(entry.get("escalate_on_final_retry", True))

        counts_by_tier[tier] += 1
        if tier == "qa":
            base["qa"] += 1
            worst["qa"] += 1
            continue

        # Best case (first attempt succeeds).
        base[tier] += 1
        if use_qa:
            base["qa"] += 1

        # Worst case (all retries consumed; volume escalates to likeness on final attempt).
        if tier == "likeness":
            worst["likeness"] += retries + 1
        elif retries >= 1 and escalate:
            worst["volume"] += retries
            worst["likeness"] += 1
        else:
            worst["volume"] += retries + 1

        if repairs > 0:
            worst["volume"] += repairs
        if use_qa:
            worst["qa"] += retries + 1 + repairs

    base_image_total = base["likeness"] + base["volume"]
    base_total = base_image_total + base["qa"]
    worst_image_total = worst["likeness"] + worst["volume"]
    worst_total = worst_image_total + worst["qa"]

    base_cost = round(
        base["likeness"] * costs["likeness"]
        + base["volume"] * costs["volume"]
        + base["qa"] * costs["qa"],
        4,
    )
    worst_cost = round(
        worst["likeness"] * costs["likeness"]
        + worst["volume"] * costs["volume"]
        + worst["qa"] * costs["qa"],
        4,
    )

    return {
        "item_count": item_count,
        "counts_by_tier": counts_by_tier,
        "max_retries": default_retries,
        "max_cell_repairs": default_repairs,
        "include_qa": bool(include_qa),
        "base_calls": {
            "likeness": base["likeness"],
            "volume": base["volume"],
            "qa": base["qa"],
            "image_total": base_image_total,
            "total": base_total,
        },
        "worst_case_calls": {
            "likeness": worst["likeness"],
            "volume": worst["volume"],
            "qa": worst["qa"],
            "image_total": worst_image_total,
            "total": worst_total,
        },
        "image_calls_without_retry": base_image_total,
        "image_calls_with_retry": worst_image_total,
        "total_calls_without_retry": base_total,
        "total_calls_with_retry": worst_total,
        "unit_costs_usd": costs,
        "estimated_cost_usd": {
            "base": base_cost,
            "worst_case": worst_cost,
        },
        "cost_note": COST_ESTIMATE_NOTE,
    }
