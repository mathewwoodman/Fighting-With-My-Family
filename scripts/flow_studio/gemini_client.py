"""Zero-dependency REST client for the Gemini Image & Vision/Text APIs.

Features:
- Reads GEMINI_API_KEY from the environment and sends it via `x-goog-api-key`
  (never logs, prints, or exposes the key in exceptions or repr).
- Two-tier smart image model routing:
  * `likeness` tier (default `gemini-3-pro-image-preview`, env `FLOW_LIKENESS_MODEL`)
  * `volume` tier (default `gemini-2.5-flash-image`, env `FLOW_VOLUME_MODEL`)
  * `qa` / planner tier (default `gemini-2.5-flash`, env `FLOW_QA_MODEL`)
- Automatic retry escalation from `volume` -> `likeness` on the final retry attempt.
- Optional `BudgetGuard` enforcement BEFORE every paid API call.
- Exponential backoff retry on HTTP 429/5xx and transient network errors with
  structured `StudioAPIError`.
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import time
import urllib.error
import urllib.request
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, List, Optional

from PIL import Image

from .budget import BudgetGuard

API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_LIKENESS_MODEL = os.environ.get("FLOW_LIKENESS_MODEL", "gemini-3-pro-image-preview")
DEFAULT_VOLUME_MODEL = os.environ.get(
    "FLOW_VOLUME_MODEL",
    os.environ.get("FLOW_IMAGE_MODEL", "gemini-2.5-flash-image"),
)
DEFAULT_IMAGE_MODEL = DEFAULT_VOLUME_MODEL
DEFAULT_QA_MODEL = os.environ.get("FLOW_QA_MODEL", "gemini-2.5-flash")

RETRYABLE_HTTP_STATUSES = (429, 500, 502, 503, 504)
_VALID_IMAGE_TIERS = ("likeness", "volume")


class StudioAPIError(RuntimeError):
    """Structured error raised for Gemini REST API or response parsing failures."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "API_ERROR",
        http_status: Optional[int] = None,
        retryable: bool = False,
        model: str = "",
        detail: str = "",
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.http_status = http_status
        self.retryable = bool(retryable)
        self.model = model
        self.detail = detail

    def to_dict(self) -> Dict[str, Any]:
        return {
            "error": self.code,
            "message": self.message,
            "http_status": self.http_status,
            "retryable": self.retryable,
            "model": self.model,
            "detail": self.detail,
        }


def resolve_image_tier(
    asset_tier: str,
    attempt: int = 0,
    max_retries: int = 2,
    force_likeness: bool = False,
) -> str:
    """Resolve effective image tier (`likeness` or `volume`) with final-retry escalation."""
    norm = str(asset_tier or "volume").strip().lower()
    if norm not in _VALID_IMAGE_TIERS:
        raise ValueError(f"Unknown image asset tier {asset_tier!r}; expected one of {_VALID_IMAGE_TIERS}")
    if force_likeness or norm == "likeness":
        return "likeness"
    if max_retries >= 1 and attempt >= max_retries:
        return "likeness"
    return "volume"


def select_image_model(
    asset_tier: str,
    attempt: int = 0,
    max_retries: int = 2,
    force_likeness: bool = False,
    *,
    likeness_model: Optional[str] = None,
    volume_model: Optional[str] = None,
) -> str:
    """Select Gemini image model for `asset_tier`, escalating volume -> likeness on final retry."""
    resolved = resolve_image_tier(
        asset_tier,
        attempt=attempt,
        max_retries=max_retries,
        force_likeness=force_likeness,
    )
    if resolved == "likeness":
        return likeness_model or DEFAULT_LIKENESS_MODEL
    return volume_model or DEFAULT_VOLUME_MODEL


def _parse_retry_after(header_value: Optional[str], default_wait: float, max_wait: float = 60.0) -> float:
    if not header_value:
        return min(default_wait, max_wait)
    try:
        parsed = float(header_value.strip())
        if parsed > 0:
            return min(parsed, max_wait)
    except ValueError:
        pass
    return min(default_wait, max_wait)


def _extract_json_object(text: str) -> Optional[Dict[str, Any]]:
    stripped = text.strip()
    if not stripped:
        return None
    # Strip markdown code fences if the model wrapped the JSON payload.
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", stripped, flags=re.IGNORECASE)
    candidates = [fence.group(1).strip(), stripped] if fence else [stripped]
    for cand in candidates:
        try:
            parsed = json.loads(cand)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    match = re.search(r"\{[\s\S]*\}", stripped)
    if match:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed
    return None


class GeminiClient:
    def __init__(
        self,
        api_key: Optional[str] = None,
        image_model: Optional[str] = None,
        qa_model: str = DEFAULT_QA_MODEL,
        likeness_model: Optional[str] = None,
        volume_model: Optional[str] = None,
        budget: Optional[BudgetGuard] = None,
        max_http_retries: int = 3,
        backoff_base: float = 2.0,
        timeout: int = 180,
    ) -> None:
        self.api_key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
        self.budget = budget
        if not self.api_key and not (self.budget is not None and self.budget.dry_run):
            raise RuntimeError("GEMINI_API_KEY is not set in the environment.")

        # Preserve backward compatibility: explicit `image_model` overrides volume default.
        self.volume_model = volume_model or image_model or DEFAULT_VOLUME_MODEL
        self.likeness_model = likeness_model or DEFAULT_LIKENESS_MODEL
        self.image_model = image_model or self.volume_model
        self.qa_model = qa_model or DEFAULT_QA_MODEL
        self.max_http_retries = max(1, int(max_http_retries))
        self.backoff_base = max(0.0, float(backoff_base))
        self.timeout = int(timeout)
        self.last_model_used: str = ""
        self.last_tier_used: str = ""

    def __repr__(self) -> str:
        return (
            f"GeminiClient(likeness_model={self.likeness_model!r}, "
            f"volume_model={self.volume_model!r}, qa_model={self.qa_model!r}, "
            f"has_budget={self.budget is not None})"
        )

    def _redact(self, text: str) -> str:
        if self.api_key and self.api_key in text:
            return text.replace(self.api_key, "[REDACTED]")
        return text

    def _post_json(
        self,
        model: str,
        payload: Dict[str, object],
        retries: Optional[int] = None,
    ) -> Dict[str, object]:
        url = f"{API_BASE}/{model}:generateContent"
        body = json.dumps(payload).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self.api_key,
        }
        max_tries = self.max_http_retries if retries is None else max(1, int(retries))
        last_err: Optional[StudioAPIError] = None

        for attempt in range(max_tries):
            req = urllib.request.Request(url, data=body, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    raw_text = resp.read().decode("utf-8")
                try:
                    parsed = json.loads(raw_text)
                except json.JSONDecodeError as e:
                    raise StudioAPIError(
                        f"Gemini returned invalid JSON envelope for {model}",
                        code="INVALID_ENVELOPE",
                        retryable=False,
                        model=model,
                        detail=self._redact(str(e)[:400]),
                    ) from e
                if not isinstance(parsed, dict):
                    raise StudioAPIError(
                        f"Unexpected non-object Gemini response for {model}",
                        code="INVALID_ENVELOPE",
                        retryable=False,
                        model=model,
                    )
                return parsed
            except urllib.error.HTTPError as e:
                detail = self._redact(e.read().decode("utf-8", errors="replace")[:400])
                retryable = e.code in RETRYABLE_HTTP_STATUSES
                last_err = StudioAPIError(
                    f"Gemini HTTP {e.code} ({model}): {detail}",
                    code=f"HTTP_{e.code}",
                    http_status=e.code,
                    retryable=retryable,
                    model=model,
                    detail=detail,
                )
                if retryable and attempt < max_tries - 1:
                    default_wait = self.backoff_base ** (attempt + 1)
                    retry_after = e.headers.get("Retry-After") if e.headers else None
                    wait_s = _parse_retry_after(retry_after, default_wait)
                    time.sleep(wait_s)
                    continue
                raise last_err from e
            except StudioAPIError:
                raise
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                detail = self._redact(str(e)[:400])
                last_err = StudioAPIError(
                    f"Gemini network error ({model}): {detail}",
                    code="NETWORK_ERROR",
                    retryable=True,
                    model=model,
                    detail=detail,
                )
                if attempt < max_tries - 1:
                    time.sleep(self.backoff_base ** (attempt + 1))
                    continue
                raise last_err from e

        raise last_err or StudioAPIError(f"Gemini request failed ({model})", code="API_ERROR", model=model)

    @staticmethod
    def _encode_image(img_or_path: object) -> Dict[str, str]:
        if isinstance(img_or_path, (str, Path)):
            p = Path(img_or_path)
            mime = mimetypes.guess_type(str(p))[0] or "image/png"
            data = base64.b64encode(p.read_bytes()).decode("ascii")
            return {"mimeType": mime, "data": data}
        if isinstance(img_or_path, Image.Image):
            buf = BytesIO()
            img_or_path.save(buf, format="PNG")
            return {"mimeType": "image/png", "data": base64.b64encode(buf.getvalue()).decode("ascii")}
        raise TypeError(f"Unsupported image input: {type(img_or_path)}")

    def _response_summary(self, data: Dict[str, object]) -> str:
        feedback = data.get("promptFeedback")
        if isinstance(feedback, dict) and feedback.get("blockReason"):
            return f"blockReason={feedback.get('blockReason')}"
        candidates = data.get("candidates")
        if isinstance(candidates, list) and candidates:
            reasons = [
                str(c.get("finishReason"))
                for c in candidates
                if isinstance(c, dict) and c.get("finishReason")
            ]
            if reasons:
                return f"finishReason={','.join(reasons)}"
        return self._redact(str(data)[:300])

    def generate_image(
        self,
        prompt: str,
        reference_images: Optional[List[object]] = None,
        aspect_ratio: str = "16:9",
        *,
        tier: str = "volume",
        attempt: int = 0,
        max_retries: int = 2,
        force_likeness: bool = False,
        model_override: Optional[str] = None,
    ) -> Image.Image:
        """Generate an image using two-tier routing with optional final-retry escalation."""
        resolved_tier = resolve_image_tier(
            tier,
            attempt=attempt,
            max_retries=max_retries,
            force_likeness=force_likeness,
        )
        model = model_override or select_image_model(
            tier,
            attempt=attempt,
            max_retries=max_retries,
            force_likeness=force_likeness,
            likeness_model=self.likeness_model,
            volume_model=self.volume_model,
        )

        # Enforce budget cap & dry-run protection BEFORE dispatching any paid call.
        if self.budget is not None:
            self.budget.assert_live_call_allowed(resolved_tier, model=model)

        parts: List[Dict[str, object]] = [{"text": prompt}]
        for ref in reference_images or []:
            parts.append({"inlineData": self._encode_image(ref)})

        payload: Dict[str, object] = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {
                "responseModalities": ["IMAGE", "TEXT"],
                "imageConfig": {"aspectRatio": aspect_ratio},
            },
        }

        if self.budget is not None:
            self.budget.record_call(resolved_tier, 1)
        self.last_model_used = model
        self.last_tier_used = resolved_tier

        data = self._post_json(model, payload)
        candidates = data.get("candidates") or []
        if isinstance(candidates, list):
            for cand in candidates:
                if not isinstance(cand, dict):
                    continue
                content = cand.get("content") or {}
                if not isinstance(content, dict):
                    continue
                for part in content.get("parts") or []:
                    if not isinstance(part, dict):
                        continue
                    inline = part.get("inlineData") or part.get("inline_data")
                    if isinstance(inline, dict) and inline.get("data"):
                        raw = base64.b64decode(inline["data"])
                        return Image.open(BytesIO(raw)).convert("RGBA")

        detail = self._response_summary(data)
        raise StudioAPIError(
            f"No image returned by {model}: {detail}",
            code="NO_IMAGE",
            retryable=False,
            model=model,
            detail=detail,
        )

    def generate_json(
        self,
        prompt: str,
        images: Optional[List[object]] = None,
        *,
        model_override: Optional[str] = None,
        temperature: Optional[float] = None,
    ) -> Dict[str, object]:
        """Generate a structured JSON object using the QA/planner tier model."""
        model = model_override or self.qa_model
        if self.budget is not None:
            self.budget.assert_live_call_allowed("qa", model=model)

        parts: List[Dict[str, object]] = [{"text": prompt}]
        for img in images or []:
            parts.append({"inlineData": self._encode_image(img)})

        gen_cfg: Dict[str, object] = {"responseMimeType": "application/json"}
        if temperature is not None:
            gen_cfg["temperature"] = float(temperature)

        payload: Dict[str, object] = {
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": gen_cfg,
        }

        if self.budget is not None:
            self.budget.record_call("qa", 1)
        self.last_model_used = model
        self.last_tier_used = "qa"

        data = self._post_json(model, payload)
        text_chunks: List[str] = []
        candidates = data.get("candidates") or []
        if isinstance(candidates, list):
            for cand in candidates:
                if not isinstance(cand, dict):
                    continue
                content = cand.get("content") or {}
                if not isinstance(content, dict):
                    continue
                for part in content.get("parts") or []:
                    if isinstance(part, dict) and part.get("text"):
                        text_chunks.append(str(part["text"]))

        text = "".join(text_chunks)
        try:
            parsed = _extract_json_object(text)
        except json.JSONDecodeError as e:
            raise StudioAPIError(
                f"Invalid JSON returned by {model}",
                code="INVALID_JSON",
                retryable=False,
                model=model,
                detail=self._redact(text[:300]),
            ) from e

        if parsed is None:
            detail = self._redact(text[:300]) or self._response_summary(data)
            raise StudioAPIError(
                f"No JSON returned by {model}: {detail}",
                code="NO_JSON",
                retryable=False,
                model=model,
                detail=detail,
            )
        return parsed
