"""Which forward passes of a scan need not run, because their answer is known.

A scan costs (label groups x chunks) forward passes, and nothing else in the
service comes close to that cost. Some of those passes cannot contribute: a
label group that asks only for phone numbers has nothing to find in a chunk
that holds three digits, because ``_precision_filter`` drops every PhoneNumber
span with fewer than seven. The gate reads that off the text and leaves the
pass out.

Two levels, set by GUARD_PII_GATE:

  strict (default)  Only what the shape filter already guarantees. The
        minimums are ``_MIN_DIGITS_BY_CATEGORY`` itself, the same table
        ``_precision_filter`` applies AFTER the pass, so a skipped pass is one
        whose every span would have been dropped. The entity list is the same
        with the gate on and off.
  wide  Also: a group that asks only for identifier NUMBERS (national id,
        passport, driving licence, tax id, bank account, IBAN, card) is left
        out for a chunk with no digit in it at all. This is a trade, not a
        guarantee: the model does find such a value written without a digit
        (a citizen service number dictated in words scored 0.86), and `wide`
        no longer does.
  off   Every pass runs.

What `wide` deliberately does NOT touch, because the model was measured finding
these without a digit in the text: a date of birth written in words ("drie
maart negentienhonderdtachtig", 0.99; the usual form in a notarial deed) and a
licence plate of letters only (0.98). An IP address is left alone too, since an
IPv6 address can be all letters.

A pass is skipped only when EVERY label it asks for has a rule and none of them
is met, so a group never runs with fewer labels than it was tuned with: the
labels of a group share one forward pass and each one's score depends on the
others (see label_groups). A group with one label outside the table always
runs. The custom group has no rule and always runs.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from .categories import GLINER_LABELS_TO_CATEGORY
from .postprocess import _MIN_DIGITS_BY_CATEGORY, _digit_count

GATE_MODES: frozenset[str] = frozenset({"strict", "wide", "off"})

# How far outside its chunk a span can end up. The model answers inside the
# chunk, and boundary repair then works on the FULL text: word edges move a
# span up to 40 characters either way (_grow_to_word_edges) and a clipped phone
# number gets back up to _PHONE_REACH (24) more. So the digits a final span can
# hold are the digits of the chunk plus this margin on both sides, and that is
# what the gate counts. Wider than the sum on purpose.
_REPAIR_MARGIN_CHARS = 96

# `strict`: the shape filter's own minimums, read from the one table.
_STRICT_MIN_DIGITS: Mapping[str, int] = _MIN_DIGITS_BY_CATEGORY

# `wide` adds: these are numbers, so a chunk without a single digit holds none.
_NUMBER_CATEGORIES: frozenset[str] = frozenset(
    {
        "NationalIdentificationNumber",
        "PassportNumber",
        "DriversLicenseNumber",
        "TaxIdentificationNumber",
        "BankAccountNumber",
        "InternationalBankingAccountNumber",
        "CreditCardNumber",
    }
)
_WIDE_MIN_DIGITS: Mapping[str, int] = {
    **dict.fromkeys(_NUMBER_CATEGORIES, 1),
    **_MIN_DIGITS_BY_CATEGORY,
}

_MIN_DIGITS_BY_MODE: Mapping[str, Mapping[str, int]] = {
    "strict": _STRICT_MIN_DIGITS,
    "wide": _WIDE_MIN_DIGITS,
    "off": {},
}


def resolve_gate_mode() -> str:
    """The configured gate level, rejecting anything unrecognised.

    Fails loud for the reason ``resolve_tier_mode`` does: a typo that silently
    became `wide` would trade detections nobody chose to trade. Blank means the
    default, because envsubst renders an undefined variable as "".
    """
    from app.config import settings

    raw = getattr(settings, "pii_gate", None)
    mode = ("" if raw is None else str(raw)).strip().lower() or "strict"
    if mode not in GATE_MODES:
        raise ValueError(f"GUARD_PII_GATE={mode!r} is not one of {sorted(GATE_MODES)}")
    return mode


def digits_needed(labels: Iterable[str], mode: str) -> int | None:
    """The fewest digits a chunk must hold for this label list to find anything.

    None when the pass always runs: the gate is off, the list is empty, or one
    of its labels has no rule.
    """
    minimums = _MIN_DIGITS_BY_MODE[mode]
    if not minimums:
        return None
    fewest: int | None = None
    for label in labels:
        need = minimums.get(GLINER_LABELS_TO_CATEGORY.get(label, ""))
        if need is None:
            return None
        fewest = need if fewest is None else min(fewest, need)
    return fewest


def _reachable_digits(text: str, offset: int, length: int) -> int:
    """Digits in the chunk and in the margin a repaired span can reach."""
    lo = max(0, offset - _REPAIR_MARGIN_CHARS)
    return _digit_count(text[lo : offset + length + _REPAIR_MARGIN_CHARS])


def gate_units(
    text: str, units: Sequence[tuple[Any, ...]], mode: str
) -> tuple[list[Any], int]:
    """``(the passes to run, how many were left out)``.

    *units* are detection's scan units: (group index, labels, threshold, chunk
    texts, chunk offsets, slice start). A unit with a label MAPPING is the
    custom group and always runs. A unit holding several chunks is one padded
    forward pass, so it is left out only when none of its chunks qualifies.
    """
    if mode == "off":
        return list(units), 0
    kept: list[Any] = []
    digits: dict[tuple[int, int], int] = {}
    needs: dict[int, int | None] = {}
    for unit in units:
        group_idx, labels, _threshold, chunk_texts, chunk_offsets = unit[:5]
        if isinstance(labels, Mapping):
            kept.append(unit)
            continue
        if group_idx not in needs:
            needs[group_idx] = digits_needed(labels, mode)
        need = needs[group_idx]
        if need is None:
            kept.append(unit)
            continue
        for chunk, offset in zip(chunk_texts, chunk_offsets, strict=False):
            key = (offset, len(chunk))
            if key not in digits:
                digits[key] = _reachable_digits(text, offset, len(chunk))
            if digits[key] >= need:
                kept.append(unit)
                break
    return kept, len(units) - len(kept)
