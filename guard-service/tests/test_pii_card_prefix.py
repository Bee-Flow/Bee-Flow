"""A digit run that starts with 0 is not a card number, whatever Luhn says."""

from __future__ import annotations

import unittest

from app.services.pii_regex import detect_regex_pii
from app.services.pii_validators import is_valid_luhn


def _cards(text: str) -> list[str]:
    return [
        e["text"] for e in detect_regex_pii(text) if e["category"] == "CreditCardNumber"
    ]


class CardPrefixTests(unittest.TestCase):
    def test_a_phone_number_behind_the_international_prefix_is_not_a_card(self):
        # All Luhn-valid: the checksum alone would call each of them a card.
        for value in (
            "0031612345673",
            "0049151123456786",
            "0031 6123 4567 8903",
            "0612345678900",
        ):
            with self.subTest(value=value):
                self.assertTrue(is_valid_luhn(value))
                self.assertEqual(_cards(f"bel {value} na vijf uur"), [])

    def test_a_grouped_run_with_a_leading_zero_is_no_mistyped_card_either(self):
        # Luhn-FAILING in the 4-4-4-4 notation is emitted as a near miss; not
        # when the first digit already says it is no card.
        value = "0031 6123 4567 8905"
        self.assertFalse(is_valid_luhn(value))
        self.assertEqual(_cards(f"bel {value} na vijf uur"), [])

    def test_a_card_is_still_a_card(self):
        for value in ("4111111111111111", "4111 1111 1111 1111", "3782 822463 10005"):
            with self.subTest(value=value):
                self.assertIn(value, _cards(f"kaart {value} graag"))

    def test_a_mistyped_card_is_still_a_near_miss(self):
        ents = [
            e
            for e in detect_regex_pii("kaart 4111 1111 1111 1112 graag")
            if e["category"] == "CreditCardNumber"
        ]
        self.assertEqual([e["text"] for e in ents], ["4111 1111 1111 1112"])
        self.assertLess(ents[0]["confidence"], 0.99)

    def test_a_card_after_a_number_that_starts_with_zero(self):
        # The greedy pattern joins the two runs; the bare twin still finds the
        # card on its own.
        self.assertIn("4111111111111111", _cards("klant 07 4111111111111111"))


if __name__ == "__main__":
    unittest.main()
