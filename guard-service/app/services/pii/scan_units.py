"""Plan label-group passes and assemble their results in submission order.

The worker pool only runs inference. Per-category acceptance, offsets,
custom labels and the coverage verdict all belong to the calling scan.
"""

from __future__ import annotations

import logging

from .categories import CATEGORY_LABELS, GLINER_LABELS_TO_CATEGORY
from .custom_labels import CUSTOM_SOURCE, _CustomSpec
from .inference import _MODEL_BATCH_SIZE, _Labels, _Outcome, _ScanUnit
from .label_groups import label_groups
from .noise import _is_noise_person_org
from .thresholds import (
    _ABSOLUTE_CEIL,
    _ABSOLUTE_FLOOR,
    _PER_CATEGORY_THRESHOLD,
    _UI_DEFAULT_THRESHOLD,
)
from .types import JsonDict

logger = logging.getLogger("guard.pii")


def _active_label_groups(categories: set[str]) -> list[list[str]]:
    """Per-group label lists intersected with the categories GLiNER is
    responsible for; a group with no active labels is a wasted model call."""
    active_groups: list[list[str]] = []
    for group in label_groups():
        active = [
            lbl for lbl in group if GLINER_LABELS_TO_CATEGORY.get(lbl) in categories
        ]
        if active:
            active_groups.append(active)
    return active_groups


def _acceptance_floor(category: str, confidence_threshold: float) -> float:
    """The per-category floor, shifted by (slider - anchor) so the slider works
    in both directions while the relative tuning between categories holds.
    Categories without a tuned entry track the slider directly (BFSF-269)."""
    tuned = _PER_CATEGORY_THRESHOLD.get(category)
    if tuned is not None:
        shifted = tuned + (confidence_threshold - _UI_DEFAULT_THRESHOLD)
        return min(_ABSOLUTE_CEIL, max(_ABSOLUTE_FLOOR, shifted))
    return min(_ABSOLUTE_CEIL, max(_ABSOLUTE_FLOOR, confidence_threshold))


def _query_threshold(group: _Labels) -> float:
    """The threshold to QUERY the model with — deliberately not the floor.

    GLiNER's span decoding is greedy and the threshold takes part in it, so a
    high query threshold changes which spans exist at all (a fitted IBAN floor
    of 0.92 as the query threshold found 0 of 90 IBANs). Query low; filter per
    category in ``_SpanCollector.accept``, the one place a floor is applied.
    """
    return _ABSOLUTE_FLOOR


class _SpanCollector:
    """Turns raw GLiNER spans (offsets local to their chunk) into accepted
    entities: the per-category floor, category gating, the Person/Org noise
    filter and cross-chunk dedup. Runs on the calling thread only.

    With a custom spec, a label the shipped map does not know is looked up in
    the spec: it is accepted at its own per-request floor, WITHOUT the
    Person/Org noise filter (a code name is no common noun), and collected into
    ``custom_entities`` so it never mixes with the built-in candidates."""

    def __init__(
        self,
        text: str,
        categories: set[str],
        confidence_threshold: float,
        custom: _CustomSpec | None = None,
    ) -> None:
        self._text = text
        self._categories = categories
        self._threshold = confidence_threshold
        self._custom = custom
        self._seen: set[tuple[int, int, str]] = set()
        self.entities: list[JsonDict] = []
        self.custom_entities: list[JsonDict] = []

    def _placed(self, ent: JsonDict, chunk_offset: int) -> tuple[int, int, str]:
        local_start = int(ent.get("start", 0))
        local_end = int(ent.get("end", local_start))
        start = chunk_offset + local_start
        end = chunk_offset + local_end
        return start, end, ent.get("text") or self._text[start:end]

    def accept(self, ent: JsonDict, chunk_offset: int) -> None:
        score = float(ent.get("score", 0))
        raw_label = (ent.get("label") or "").lower()
        category = GLINER_LABELS_TO_CATEGORY.get(raw_label)
        if category is None:
            if self._custom is not None and self._custom.knows(raw_label):
                self._accept_custom(raw_label, score, ent, chunk_offset)
            return
        if category not in self._categories:
            return
        if score < _acceptance_floor(category, self._threshold):
            return

        start, end, word = self._placed(ent, chunk_offset)

        if category in ("Person", "Organization") and _is_noise_person_org(word):
            return

        key = (start, end, category)
        if key in self._seen:
            return
        self._seen.add(key)

        self.entities.append(
            {
                "text": word,
                "category": category,
                "label": CATEGORY_LABELS.get(category, category),
                "confidence": round(score, 4),
                "offset": start,
                "length": end - start,
                "source": "model",
            }
        )

    def _accept_custom(
        self, label_id: str, score: float, ent: JsonDict, chunk_offset: int
    ) -> None:
        if self._custom is None or score < self._custom.floor_for(label_id):
            return
        start, end, word = self._placed(ent, chunk_offset)
        # Ids never equal a shipped category name, so one seen-set serves both.
        key = (start, end, label_id)
        if key in self._seen:
            return
        self._seen.add(key)
        self.custom_entities.append(
            {
                "text": word,
                "category": label_id,
                "label": label_id,
                "confidence": round(score, 4),
                "offset": start,
                "length": end - start,
                "source": CUSTOM_SOURCE,
            }
        )


def _scan_units(
    active_groups: list[_Labels],
    chunks: list[tuple[int, str]],
    first_group_idx: int = 0,
) -> list[_ScanUnit]:
    """A scan is a queue of independent (label group x chunk slice) passes;
    small fixed batches keep peak memory bounded per forward pass.
    ``first_group_idx`` numbers a group queued after others (the custom one)."""
    chunk_texts = [c for _, c in chunks]
    chunk_offsets = [off for off, _ in chunks]
    units: list[_ScanUnit] = []
    for group_idx, group_labels in enumerate(active_groups, first_group_idx):
        group_threshold = _query_threshold(group_labels)
        for i in range(0, len(chunk_texts), _MODEL_BATCH_SIZE):
            units.append(
                (
                    group_idx,
                    group_labels,
                    group_threshold,
                    chunk_texts[i : i + _MODEL_BATCH_SIZE],
                    chunk_offsets[i : i + _MODEL_BATCH_SIZE],
                    i,
                )
            )
    return units


def _collect_outcomes(
    units: list[_ScanUnit],
    outcomes: list[_Outcome],
    collector: _SpanCollector,
) -> tuple[dict[int, int], dict[int, int]]:
    """Collect successful passes and count missing chunks for each group."""
    slices_total: dict[int, int] = {}
    slices_failed: dict[int, int] = {}
    for unit, (batched, exc) in zip(units, outcomes, strict=True):
        group_idx, _labels, _thr, _texts, sub_offsets, _i = unit
        slices_total[group_idx] = slices_total.get(group_idx, 0) + 1
        if exc is not None or batched is None:
            slices_failed[group_idx] = slices_failed.get(group_idx, 0) + 1
            continue
        for raw, chunk_offset in zip(batched, sub_offsets, strict=True):
            for ent in raw:
                collector.accept(ent, chunk_offset)
    return slices_total, slices_failed


def _failed_groups(
    active_groups: list[_Labels],
    slices_total: dict[int, int],
    slices_failed: dict[int, int],
    label_map: dict[str, str] | None = None,
) -> tuple[int, set[str]]:
    """How many groups failed outright, and which categories lost coverage.

    ``label_map`` is the shipped map, merged with the custom ids when the
    request has any (a NEW dict; the shipped one is never written to), so a
    dead custom group reports exactly its own ids."""
    label_map = GLINER_LABELS_TO_CATEGORY if label_map is None else label_map
    groups_failed = 0
    failed_categories: set[str] = set()
    for group_idx, group_labels in enumerate(active_groups):
        total = slices_total.get(group_idx, 0)
        failures = slices_failed.get(group_idx, 0)
        if not failures:
            continue
        if failures == total:
            groups_failed += 1
        # A different chunk's success cannot restore coverage for this one.
        failed_categories.update(
            label_map[lbl] for lbl in group_labels if lbl in label_map
        )
    return groups_failed, failed_categories


def _label_map(custom: _CustomSpec | None) -> dict[str, str] | None:
    if custom is None:
        return None
    return {**GLINER_LABELS_TO_CATEGORY, **custom.label_to_category}


def _degraded_signal(
    groups_attempted: int, groups_failed: int, failed_categories: set[str]
) -> tuple[bool, str | None]:
    """Complete loss always degrades the scan. Any uncovered category in
    any attempted chunk follows the configured partial failure policy."""
    from app.config import settings

    degraded = groups_attempted > 0 and groups_failed == groups_attempted
    degraded_reason = "gliner_predict_failed" if degraded else None
    if (
        not degraded
        and failed_categories
        and getattr(settings, "pii_degrade_on_partial_group_failure", True)
    ):
        degraded = True
        degraded_reason = "gliner_group_failed:" + ",".join(sorted(failed_categories))
        logger.warning(
            "[PiiService] incomplete scan (%d/%d groups failed entirely), "
            "categories with missing coverage: %s",
            groups_failed,
            groups_attempted,
            sorted(failed_categories),
        )
    return degraded, degraded_reason
