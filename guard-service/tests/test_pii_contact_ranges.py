"""Exact redaction ranges for synthetic mailboxes and domestic accounts."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services.pii import fingerprint
from app.services.pii_regex import detect_regex_pii, regex_complete_categories


class MailboxTests(unittest.TestCase):
    def test_international_mailboxes_keep_the_original_offsets(self):
        for value in (
            "zoë.proef+extra@example.org",
            "zoe\u0308.proef@example.org",
            "zoe@bu\u0308cher.exa\u0301mple",
            "léa.d'essai@example.org",
            "δοκιμή@παράδειγμα.test",
            "試験@例え.テスト",
            "O’Test@bücher.example",
            "case_1@xn--bcher-kva.example",
            "contact@example.xn--p1ai",
        ):
            with self.subTest(value=value):
                prefix = "📬 Naar <"
                text = f"{prefix}{value}>."
                hits = detect_regex_pii(text, {"Email"})
                self.assertEqual(len(hits), 1)
                result = hits[0]
                self.assertEqual(result["offset"], len(prefix))
                self.assertEqual(result["length"], len(value))
                self.assertEqual(result["text"], value)
                start = result["offset"]
                end = start + result["length"]
                self.assertEqual(text[:start] + text[end:], prefix + ">.")

    def test_separate_fields_quotes_and_sentence_punctuation(self):
        first = "test+mail@example.com"
        last = "tést@example.net"
        for text in (
            f"'{first}', '{last}'.",
            f'["{first}","{last}"]',
            f"{first}\n{last}",
        ):
            with self.subTest(text=text):
                hits = detect_regex_pii(text, {"Email"})
                self.assertEqual([x["text"] for x in hits], [first, last])
                self.assertFalse(detect_regex_pii(text, {"BankAccountNumber"}))

    def test_long_unbroken_words_do_not_start_a_match_at_every_suffix(self):
        # The result after the long column must still use the source offset.
        word = "a" * 100_000
        value = "tést@example.org"
        result = detect_regex_pii(f"{word} {value}", {"Email"})
        self.assertEqual([x["offset"] for x in result], [len(word) + 1])

    def test_mentions_and_local_domains_do_not_count(self):
        self.assertFalse(detect_regex_pii("@team, zoek x@y of user@local", {"Email"}))


class DomesticAccountTests(unittest.TestCase):
    def test_only_the_account_is_masked(self):
        for lead, value in (
            ("oud rekeningnummer ", "0012345678"),
            ("Rekeningnr.: ", "987654321"),
            ("Het bankrekeningnummer is ", "12.34.56.789"),
            ("bankrekening: ", "12 34 56 789"),
            ("Rek. nr. ", "9876543210"),
        ):
            with self.subTest(lead=lead):
                text = f"{lead}{value}, referentie 0000000000"
                hits = detect_regex_pii(text, {"BankAccountNumber"}, ["NL"])
                self.assertEqual([h["text"] for h in hits], [value])
                self.assertEqual(hits[0]["offset"], len(lead))
                self.assertEqual(hits[0]["length"], len(value))
                self.assertTrue(hits[0]["context_hit"])

    def test_does_not_turn_other_numbers_into_accounts(self):
        for text in (
            "Ordernummer 0012345678",
            "Rekening 0012345678",
            "Rekeningnummer onbekend, factuurnummer 0012345678",
            "Rekeningnummer 14, daarna 0012345678",
            "Rekeningnummer:\n0012345678",
            "Rekeningnummer:\t0012345678",
            "Rekeningnummer 00123456789",
            "Rekeningnummer NL00 TEST 0012345678",
        ):
            with self.subTest(text=text):
                self.assertFalse(detect_regex_pii(text, {"BankAccountNumber"}))

    def test_respects_region_category_and_continues_to_ask_the_model(self):
        text = "Rekeningnummer: 0012345678"
        self.assertTrue(detect_regex_pii(text, {"BankAccountNumber"}))
        self.assertFalse(detect_regex_pii(text, {"BankAccountNumber"}, ["DE"]))
        self.assertFalse(detect_regex_pii(text, {"Email"}, ["NL"]))
        self.assertNotIn("BankAccountNumber", regex_complete_categories(["NL"]))


class PatternCacheTests(unittest.TestCase):
    def test_old_ranges_are_not_read_after_a_pattern_change(self):
        for mode in ("on", "shadow", "off"):
            with (
                self.subTest(mode=mode),
                patch.object(fingerprint, "resolve_tier_mode", return_value=mode),
            ):
                old = fingerprint.engine_fingerprint_digest()
                with patch.object(fingerprint, "_PATTERN_REVISION", 999):
                    new = fingerprint.engine_fingerprint_digest()
                self.assertEqual(old == new, mode == "off")
