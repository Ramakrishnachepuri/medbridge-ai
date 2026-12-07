"""Reading free-tier quota signals from the providers themselves.

* Gemini 429 RESOURCE_EXHAUSTED carries google.rpc.QuotaFailure violations (quotaId such as
  "GenerateRequestsPerDayPerProjectPerModel-FreeTier" or "...PerMinute...") and a RetryInfo
  retryDelay ("43s"). A per-day quota resets at midnight America/Los_Angeles.
* Groq sends x-ratelimit-* headers on every response (requests = per DAY, tokens = per MINUTE,
  https://console.groq.com/docs/rate-limits) and retry-after (seconds) on 429. The 429 body says
  which limit was hit, e.g. "... on requests per day (RPD) ...".

Only enum names, numbers and durations are read from these; never message text or request data.
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

PACIFIC = ZoneInfo("America/Los_Angeles")
_DUR = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")


def parse_duration(text: str | None) -> float | None:
    """'2m59.56s' -> 179.56, '7.66s' -> 7.66, '120ms' -> 0.12, '1h2m' -> 3720, '43s' -> 43, '5' -> 5."""
    if text is None:
        return None
    t = str(text).strip().lower()
    if not t:
        return None
    try:
        return max(0.0, float(t))
    except ValueError:
        pass
    parts = _DUR.findall(t)
    if not parts or "".join(n + u for n, u in parts) != t.replace(" ", ""):
        return None
    mult = {"h": 3600.0, "m": 60.0, "s": 1.0, "ms": 0.001}
    return sum(float(n) * mult[u] for n, u in parts)


def seconds_to_pacific_midnight(now: float | None = None) -> float:
    now = time.time() if now is None else now
    d = datetime.fromtimestamp(now, PACIFIC)
    nxt = (d + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    # replace() on an aware datetime keeps the old UTC offset; re-localise across DST changes.
    nxt = datetime(nxt.year, nxt.month, nxt.day, tzinfo=PACIFIC)
    return max(1.0, nxt.timestamp() - now)


def gemini_error_info(details) -> dict:
    """From a google-genai APIError.details (the error JSON), pull only safe fields."""
    out: dict = {"status": None, "reasons": [], "quota_ids": [], "retry_after_s": None, "fields": []}
    err = details.get("error", details) if isinstance(details, dict) else {}
    if not isinstance(err, dict):
        return out
    st = err.get("status")
    out["status"] = st if isinstance(st, str) and re.fullmatch(r"[A-Z_]{2,40}", st) else None
    for d in err.get("details") or []:
        if not isinstance(d, dict):
            continue
        typ = str(d.get("@type", ""))
        if typ.endswith("ErrorInfo") and isinstance(d.get("reason"), str):
            out["reasons"].append(d["reason"][:60])
        elif typ.endswith("QuotaFailure"):
            for v in d.get("violations") or []:
                if isinstance(v, dict) and isinstance(v.get("quotaId"), str):
                    out["quota_ids"].append(v["quotaId"][:80])
        elif typ.endswith("RetryInfo"):
            out["retry_after_s"] = parse_duration(d.get("retryDelay"))
        elif typ.endswith("BadRequest"):
            for v in d.get("fieldViolations") or []:
                if isinstance(v, dict) and isinstance(v.get("field"), str):
                    out["fields"].append(re.sub(r"[^A-Za-z0-9_.\[\]]", "", v["field"])[:60])
    return out


# Known Gemini error messages -> short tags. Only the tag is kept, never the message itself.
_MSG_TAGS = [
    (re.compile(r"location is not supported", re.I), "location_not_supported"),
    (re.compile(r"free tier is not available in your country", re.I), "free_tier_not_in_country"),
    (re.compile(r"free tier", re.I), "free_tier_unavailable"),
    (re.compile(r"billing", re.I), "billing_required"),
    (re.compile(r"verif", re.I), "verification_required"),
    (re.compile(r"api key (not valid|expired)|invalid api key", re.I), "api_key_invalid"),
    (re.compile(r"leaked", re.I), "api_key_leaked"),
    (re.compile(r"not found|is not supported for generatecontent", re.I), "model_not_found"),
]


def gemini_message_tag(details) -> str | None:
    err = details.get("error", details) if isinstance(details, dict) else {}
    msg = err.get("message") if isinstance(err, dict) else None
    if not isinstance(msg, str):
        return None
    for rx, tag in _MSG_TAGS:
        if rx.search(msg):
            return tag
    return "other"


def gemini_quota_scope(info: dict) -> str:
    ids = " ".join(info.get("quota_ids") or [])
    if "PerDay" in ids:
        return "day"
    return "minute"


_GROQ_LIMIT = re.compile(r"\((RPM|RPD|TPM|TPD)\)")


def groq_limit_hit(body) -> str | None:
    """'RPD' / 'TPD' / 'RPM' / 'TPM' from a Groq 429 body, if stated."""
    try:
        msg = body.get("error", {}).get("message", "")
    except AttributeError:
        return None
    m = _GROQ_LIMIT.search(msg if isinstance(msg, str) else "")
    return m.group(1) if m else None


def _int(v) -> int | None:
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def groq_rate_headers(headers) -> dict:
    """Groq x-ratelimit-* headers -> numbers. requests = per day, tokens = per minute."""
    h = {k.lower(): v for k, v in dict(headers or {}).items()}
    out = {
        "limit_requests_day": _int(h.get("x-ratelimit-limit-requests")),
        "remaining_requests_day": _int(h.get("x-ratelimit-remaining-requests")),
        "reset_requests_s": parse_duration(h.get("x-ratelimit-reset-requests")),
        "limit_tokens_minute": _int(h.get("x-ratelimit-limit-tokens")),
        "remaining_tokens_minute": _int(h.get("x-ratelimit-remaining-tokens")),
        "reset_tokens_s": parse_duration(h.get("x-ratelimit-reset-tokens")),
        "retry_after_s": parse_duration(h.get("retry-after")),
    }
    return {k: v for k, v in out.items() if v is not None}
