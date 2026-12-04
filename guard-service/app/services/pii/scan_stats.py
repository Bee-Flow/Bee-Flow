"""What one scan measured: the request-local timers and the pii.scan numbers.

Counts and durations only, never text. Kept apart from ``detection`` so the
pass itself and the bookkeeping about it can each be read on their own.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class _Timings:
    """Request-local accumulators for the pii.scan line: time spent waiting
    for the inference lock, and time inside each forward pass."""

    lock_wait_ms: list[float] = field(default_factory=list)
    predict_ms: list[float] = field(default_factory=list)


def _scan_stats(
    chunks: int, groups: int, timings: _Timings, workers: int, skipped: int = 0
) -> dict[str, float | int]:
    """Diagnosability floor (counts/durations only): what the pii.scan line
    needs to tell "queued behind another scan" from "the model is slow".
    ``predict_ms`` is the SUM over passes, so under fan-out it exceeds the
    wall clock; ``predict_ms_max`` is the slowest single pass. ``skipped`` is
    the passes the gate left out (pass_gate), so chunks x groups is still
    passes + skipped."""
    predict_ms = timings.predict_ms
    return {
        "chunks": chunks,
        "groups": groups,
        "lock_wait_ms": round(sum(timings.lock_wait_ms), 1),
        "passes": len(predict_ms),
        "skipped": skipped,
        "predict_ms": round(sum(predict_ms), 1),
        "predict_ms_max": round(max(predict_ms), 1) if predict_ms else 0.0,
        "workers": workers,
    }
