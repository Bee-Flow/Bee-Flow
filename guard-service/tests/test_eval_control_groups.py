"""Reference comparisons must keep the same independent controls."""

from __future__ import annotations

import unittest

from eval.categories import CONTROL_GROUP, HIGH_RISK
from eval.metrics import reference_control_micro
from eval.run_eval import gate


class ControlGroupTests(unittest.TestCase):
    def test_account_numbers_are_checked_for_precision_and_recall(self):
        category = "BankAccountNumber"
        self.assertNotIn(category, CONTROL_GROUP)
        self.assertIn(category, HIGH_RISK)
        expected = {"precision": 1.0, "recall": 1.0, "tp": 80, "fp": 0, "fn": 0}
        baseline = {
            "overall": {
                "micro": {"precision": 1.0, "f1": 1.0},
                "per_category": {category: expected},
            },
            "meta": {"corpus_lock": {"test": "same"}},
        }
        regressed = dict(expected, precision=0.8, recall=0.8, tp=64, fp=16, fn=16)
        current = {
            **baseline,
            "overall": {
                **baseline["overall"],
                "per_category": {category: regressed},
            },
        }
        failures = gate(current, baseline, 0.02, "all")
        for metric in ("precision", "recall"):
            self.assertTrue(
                any(f"{category} {metric} dropped" in row for row in failures),
                failures,
            )

    def test_a_historical_control_is_recomputed_from_the_fixed_labels(self):
        # The old account results account for the difference between the
        # published total and the unchanged categories. Pool counts, not F1s.
        rows = {
            "Address": {"tp": 20, "fp": 1, "fn": 2},
            "Medication": {"tp": 80, "fp": 9, "fn": 8},
            "BankAccountNumber": {"tp": 0, "fp": 10, "fn": 10},
        }
        baseline = {"control_group": {"micro": {"f1": 0.8333}, "per_category": rows}}
        summary = reference_control_micro(
            baseline, frozenset({"Address", "Medication"})
        )
        self.assertEqual(summary["f1"], 0.9091)
        self.assertEqual((summary["tp"], summary["fp"], summary["fn"]), (100, 10, 10))
        self.assertEqual(baseline["control_group"]["micro"]["f1"], 0.8333)

    def test_a_missing_control_cannot_be_silently_removed(self):
        old = {"f1": 0.8}
        for rows in ({}, {"Address": {}, "BankAccountNumber": {}}):
            with self.subTest(rows=rows):
                report = {"control_group": {"micro": old, "per_category": rows}}
                self.assertEqual(reference_control_micro(report, CONTROL_GROUP), old)
