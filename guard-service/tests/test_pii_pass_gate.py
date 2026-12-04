"""The pass gate: which (label group x chunk) forward passes a scan leaves out.

No model: a fake answers per label and records every call, so a test can read
which passes were issued. See app/services/pii/pass_gate.py.
"""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.config import settings
from app.services.pii import (
    _MIN_DIGITS_BY_CATEGORY,
    _engine_fingerprint,
    get_pii_service,
    label_groups,
    resolve_gate_mode,
)
from app.services.pii.pass_gate import (
    _REPAIR_MARGIN_CHARS,
    _STRICT_MIN_DIGITS,
    digits_needed,
    gate_units,
)
from fakes import mark_ready

G1, G2, G3, G4, G5, G6, G7 = range(7)


def _unit(group_idx, labels, text, start, end):
    """One scan unit over ``text[start:end]``, shaped as detection queues it."""
    return (group_idx, labels, 0.1, [text[start:end]], [start], 0)


class SpanModel:
    """Answers each label with the configured substrings; records every call."""

    def __init__(self, by_label=None, fail=False):
        self.by_label = by_label or {}
        self.fail = fail
        self.calls = []

    def inference(self, texts, labels, threshold=0.0, **kwargs):
        self.calls.append((list(texts), labels))
        if self.fail:
            raise RuntimeError("forward pass failed")
        out = []
        for text in texts:
            spans = []
            for label in labels:
                for value in self.by_label.get(label, ()):
                    idx = text.find(value)
                    if idx != -1:
                        spans.append(
                            {
                                "label": label,
                                "score": 0.95,
                                "start": idx,
                                "end": idx + len(value),
                                "text": value,
                            }
                        )
            out.append(spans)
        return out

    def asked(self, label):
        """How many passes asked for *label*."""
        return sum(1 for _texts, labels in self.calls if label in labels)


def _scan(model, text, gate, categories=None):
    """One scan with the tier on, every region, and the gate at *gate*."""
    svc = get_pii_service()
    mark_ready(svc, model)
    with (
        patch.object(settings, "pii_regex_tier", "on"),
        patch.object(settings, "pii_regions", "*"),
        patch.object(settings, "pii_gate", gate),
    ):
        return svc.detect(text, confidence_threshold=0.7, enabled_categories=categories)


def _entities(result):
    return [(e["category"], e["offset"], e["length"]) for e in result["entities"]]


class GateModeTests(unittest.TestCase):
    def _mode(self, value):
        with patch.object(settings, "pii_gate", value):
            return resolve_gate_mode()

    def test_the_default_is_strict(self):
        self.assertEqual(type(settings).model_fields["pii_gate"].default, "strict")

    def test_blank_means_the_default(self):
        for blank in ("", "   ", "\t", None):
            with self.subTest(value=blank):
                self.assertEqual(self._mode(blank), "strict")

    def test_case_and_spaces_do_not_matter(self):
        self.assertEqual(self._mode("  WIDE "), "wide")
        self.assertEqual(self._mode("Off"), "off")

    def test_an_unknown_level_is_refused(self):
        for bad in ("on", "true", "wider", "0"):
            with self.subTest(value=bad), self.assertRaises(ValueError):
                self._mode(bad)

    def test_the_level_is_part_of_the_engine_fingerprint(self):
        with patch.object(settings, "pii_gate", "strict"):
            strict = _engine_fingerprint()
        with patch.object(settings, "pii_gate", "wide"):
            wide = _engine_fingerprint()
        self.assertNotEqual(strict, wide, "wide would serve a result cached by strict")


class DigitsNeededTests(unittest.TestCase):
    def test_strict_is_the_shape_filters_own_table(self):
        # One table: a minimum the shape filter drops below is the minimum the
        # gate skips below. Two tables could drift apart.
        self.assertIs(_STRICT_MIN_DIGITS, _MIN_DIGITS_BY_CATEGORY)

    def test_strict_knows_phone_numbers_and_ssns_only(self):
        self.assertEqual(digits_needed(["phone number"], "strict"), 7)
        self.assertEqual(digits_needed(["social security number"], "strict"), 9)
        self.assertEqual(
            digits_needed(["phone number", "social security number"], "strict"), 7
        )
        for labels in (["passport number"], ["burgerservicenummer"], ["iban"]):
            with self.subTest(labels=labels):
                self.assertIsNone(digits_needed(labels, "strict"))

    def test_one_label_without_a_rule_keeps_the_whole_pass(self):
        # The labels of a group share one forward pass; dropping one would
        # change the scores of the others, so the pass runs as it was tuned.
        self.assertIsNone(digits_needed(["phone number", "email address"], "strict"))
        self.assertIsNone(digits_needed(["phone number", "email address"], "wide"))

    def test_wide_adds_the_identifier_numbers(self):
        groups = label_groups()
        self.assertEqual(digits_needed(groups[G5], "wide"), 1)
        self.assertEqual(digits_needed(groups[G6], "wide"), 1)
        self.assertEqual(digits_needed(groups[G4], "wide"), 1)

    def test_dates_of_birth_and_licence_plates_are_never_gated(self):
        # Both are found without a digit in the text: a date of birth written
        # in words, a plate of letters only.
        for mode in ("strict", "wide"):
            for labels in (["date of birth"], ["license plate number"]):
                with self.subTest(mode=mode, labels=labels):
                    self.assertIsNone(digits_needed(labels, mode))
            self.assertIsNone(digits_needed(label_groups()[G7], mode))

    def test_names_and_health_are_never_gated(self):
        groups = label_groups()
        for mode in ("strict", "wide"):
            for idx in (G1, G2):
                with self.subTest(mode=mode, group=idx):
                    self.assertIsNone(digits_needed(groups[idx], mode))

    def test_off_and_an_empty_list_have_no_rule(self):
        self.assertIsNone(digits_needed(["phone number"], "off"))
        self.assertIsNone(digits_needed([], "strict"))


class GateUnitsTests(unittest.TestCase):
    def test_a_phone_pass_is_left_out_below_seven_digits(self):
        text = "Bel om 12:30 terug, kamer 4."
        units = [
            _unit(0, ["person"], text, 0, len(text)),
            _unit(1, ["phone number"], text, 0, len(text)),
        ]
        kept, skipped = gate_units(text, units, "strict")
        self.assertEqual([u[0] for u in kept], [0])
        self.assertEqual(skipped, 1)

    def test_a_phone_pass_runs_from_seven_digits(self):
        text = "Bel 020 123 45 67."
        units = [_unit(0, ["phone number"], text, 0, len(text))]
        kept, skipped = gate_units(text, units, "strict")
        self.assertEqual((len(kept), skipped), (1, 0))

    def test_digits_just_outside_the_chunk_count(self):
        # A chunk can end inside a number. Boundary repair grows the span over
        # the full text, so the part outside the chunk is part of the answer.
        text = "Het nummer is 0612345678 en verder niets."
        cut = text.index("0612345678") + 4
        head = _unit(0, ["phone number"], text, 0, cut)
        self.assertEqual(sum(c.isdigit() for c in head[3][0]), 4)
        kept, skipped = gate_units(text, [head], "strict")
        self.assertEqual((len(kept), skipped), (1, 0))

    def test_digits_beyond_the_repair_margin_do_not_count(self):
        filler = "woord " * (_REPAIR_MARGIN_CHARS // 6 + 2)
        text = "Bel 06 12 " + filler + "34 56 78 90."
        cut = len("Bel 06 12 ")
        kept, skipped = gate_units(
            text, [_unit(0, ["phone number"], text, 0, cut)], "strict"
        )
        self.assertEqual((len(kept), skipped), (0, 1))

    def test_the_custom_group_always_runs(self):
        text = "Project Zonnewijzer start maandag."
        units = [_unit(3, {"c1": "project code name"}, text, 0, len(text))]
        for mode in ("strict", "wide"):
            with self.subTest(mode=mode):
                kept, skipped = gate_units(text, units, mode)
                self.assertEqual((len(kept), skipped), (1, 0))

    def test_a_pass_over_several_chunks_runs_when_one_of_them_qualifies(self):
        text = "Geen cijfers hier." + " " * 200 + "Bel 020 123 45 67."
        second = text.index("Bel")
        unit = (
            0,
            ["phone number"],
            0.1,
            [text[:18], text[second:]],
            [0, second],
            0,
        )
        kept, skipped = gate_units(text, [unit], "strict")
        self.assertEqual((len(kept), skipped), (1, 0))

    def test_off_runs_everything(self):
        text = "Geen cijfers hier."
        units = [_unit(0, ["phone number"], text, 0, len(text))]
        kept, skipped = gate_units(text, units, "off")
        self.assertEqual((kept, skipped), (units, 0))


class GatedScanTests(unittest.TestCase):
    TEXT_NO_DIGITS = "Beste Sanne, kun je mij vanmiddag even terugbellen? Groet, Mark"

    def test_strict_issues_no_phone_pass_on_text_without_a_number(self):
        model = SpanModel({"person": ["Sanne"]})
        result = _scan(model, self.TEXT_NO_DIGITS, "strict")
        self.assertEqual(model.asked("phone number"), 0)
        self.assertGreater(model.asked("person"), 0)
        self.assertIn(
            ("Person", self.TEXT_NO_DIGITS.index("Sanne"), 5), _entities(result)
        )

    def test_off_issues_every_pass(self):
        model = SpanModel({"person": ["Sanne"]})
        _scan(model, self.TEXT_NO_DIGITS, "off")
        self.assertGreater(model.asked("phone number"), 0)

    def test_strict_and_off_return_the_same_entities(self):
        # The model answers "phone number" with a span of six digits. With the
        # gate off the pass runs and the shape filter drops the span; with the
        # gate on the pass does not run. Either way it is not in the result.
        short = "Sanne zit op toestel 12 34 56, Mark is er vanmiddag niet."
        whole = "Sanne is bereikbaar op 06 12 34 56 78, Mark is er vanmiddag niet."
        by_label = {
            "person": ["Sanne", "Mark"],
            "phone number": ["12 34 56", "06 12 34 56 78"],
        }
        for text in (short, whole):
            with self.subTest(text=text):
                off = _scan(SpanModel(by_label), text, "off")
                strict_model = SpanModel(by_label)
                strict = _scan(strict_model, text, "strict")
                self.assertEqual(_entities(strict), _entities(off))
        self.assertEqual(
            [c for c, _o, _l in _entities(strict)].count("PhoneNumber"),
            1,
            "the whole number must still be found with the gate on",
        )
        self.assertGreater(strict_model.asked("phone number"), 0)

    def test_the_stats_account_for_every_pass(self):
        svc = get_pii_service()
        mark_ready(svc, SpanModel({"person": ["Sanne"]}))
        with (
            patch.object(settings, "pii_regex_tier", "on"),
            patch.object(settings, "pii_regions", "*"),
            patch.object(settings, "pii_gate", "strict"),
        ):
            _ents, meta = svc._detect_raw(
                self.TEXT_NO_DIGITS,
                confidence_threshold=0.7,
                enabled_categories=["Person", "PhoneNumber"],
            )
        stats = meta["scan_stats"]
        self.assertEqual(stats["groups"], 2)
        self.assertEqual(stats["skipped"], stats["chunks"])
        self.assertEqual(
            stats["passes"] + stats["skipped"], stats["chunks"] * stats["groups"]
        )

    def test_wide_leaves_out_the_identifier_groups_on_text_without_a_digit(self):
        model = SpanModel({"person": ["Sanne"]})
        _scan(model, self.TEXT_NO_DIGITS, "wide")
        self.assertEqual(model.asked("burgerservicenummer"), 0)
        self.assertEqual(model.asked("passport number"), 0)
        self.assertEqual(model.asked("phone number"), 0)
        self.assertGreater(model.asked("person"), 0)
        self.assertGreater(model.asked("medical condition"), 0)

    def test_wide_still_finds_a_date_of_birth_written_in_words(self):
        text = (
            "Mevrouw Jansen, geboren op drie maart negentienhonderdtachtig te Utrecht."
        )
        value = "drie maart negentienhonderdtachtig"
        model = SpanModel({"date of birth": [value]})
        result = _scan(model, text, "wide")
        self.assertGreater(model.asked("date of birth"), 0)
        self.assertIn(("DateOfBirth", text.index(value), len(value)), _entities(result))

    def test_wide_runs_the_identifier_groups_once_there_is_a_digit(self):
        text = "Het paspoortnummer van Sanne is NX4R7K2P1."
        model = SpanModel({"passport number": ["NX4R7K2P1"]})
        result = _scan(model, text, "wide")
        self.assertGreater(model.asked("passport number"), 0)
        self.assertIn(("PassportNumber", text.index("NX4R7K2P1"), 9), _entities(result))

    def test_every_pass_failing_is_still_the_model_failing(self):
        # The gated-out groups ran nothing, so they are no evidence that the
        # model works: when every pass that did run fails, the scan reports the
        # model as failed, exactly as it does without the gate.
        result = _scan(SpanModel(fail=True), self.TEXT_NO_DIGITS, "strict")
        self.assertTrue(result["degraded"])
        self.assertEqual(result["degraded_reason"], "gliner_predict_failed")

    def test_a_request_whose_only_pass_is_gated_out_is_not_degraded(self):
        model = SpanModel(fail=True)
        result = _scan(model, self.TEXT_NO_DIGITS, "strict", ["PhoneNumber"])
        self.assertEqual(model.calls, [])
        self.assertFalse(result["degraded"])
        self.assertEqual(result["entities"], [])


if __name__ == "__main__":
    unittest.main()
