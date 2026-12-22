"""One successful chunk cannot vouch for a different part of a message."""

from __future__ import annotations

import asyncio
import threading
import unittest
from unittest.mock import patch

from app.config import settings
from app.services.pii import PiiService, engine_fingerprint_digest
from fakes import FakeGliner, FakeRedis, mark_ready

_MARKER = "synthetic-only-error-detail"
_TEXT = "Sanne heeft de notulen bijgewerkt. " + "verslag " * 160 + _MARKER


class PartialModel(FakeGliner):
    """The first chunk works. The last either raises or omits its batch row."""

    missing_row = False

    def inference(self, texts, labels, **kwargs):
        if _MARKER in texts[0] and "person" in labels:
            if self.missing_row:
                return []
            raise RuntimeError(_MARKER)
        return super().inference(texts, labels, **kwargs)


class PartialScanTests(unittest.TestCase):
    def setUp(self):
        svc = object.__new__(PiiService)
        svc._lock_mode = "global"
        svc._inference_lock = threading.Lock()
        svc._predict_workers = 1
        svc._predict_pool = None
        svc._tokenizer = None
        svc._text_token_budget = None
        svc._overlap_tokens = None
        self.model = mark_ready(svc, PartialModel(["Sanne"]))
        self.svc = svc
        self.enterContext(patch.object(settings, "pii_regex_tier", "on"))
        self.enterContext(
            patch.object(settings, "pii_degrade_on_partial_group_failure", True)
        )

    def test_a_missed_chunk_reports_the_affected_category_without_logging_input(self):
        with self.assertLogs("guard.pii", level="ERROR") as log:
            out = self.svc.detect(_TEXT, enabled_categories=["Person", "Email"])
        self.assertGreater(out["scan_stats"]["chunks"], 1)
        self.assertGreaterEqual(out["scan_stats"]["prepare_ms"], 0)
        self.assertGreaterEqual(out["scan_stats"]["passes_wall_ms"], 0)
        self.assertEqual([e["text"] for e in out["entities"]], ["Sanne"])
        self.assertTrue(out["degraded"])
        self.assertEqual(out["degraded_categories"], ["Person"])
        self.assertEqual(out["degraded_reason"], "gliner_group_failed:Person")
        self.assertNotIn(_MARKER, str(log.output))

    def test_one_missing_custom_chunk_does_not_discard_successful_built_ins(self):
        class CustomGap(FakeGliner):
            def inference(self, texts, labels, **kwargs):
                if isinstance(labels, dict) and _MARKER in texts[0]:
                    raise RuntimeError(_MARKER)
                return super().inference(texts, labels, **kwargs)

        mark_ready(self.svc, CustomGap(["Sanne"]))
        custom_id = "cdt_0a1b2c3d4e"
        labels = [{"id": custom_id, "prompt": "project code", "floor": 0.6}]
        with (
            patch("app.services.pii.cache._cache_redis", return_value=None),
            self.assertLogs("guard.pii", level="ERROR") as log,
        ):
            result = asyncio.run(
                self.svc.detect_async(
                    _TEXT, enabled_categories=["Person"], custom_labels=labels
                )
            )
        self.assertTrue(result["degraded"])
        self.assertEqual(result["degraded_categories"], [custom_id])
        self.assertEqual([e["text"] for e in result["entities"]], ["Sanne"])
        self.assertNotIn(_MARKER, str(log.output))

    def test_a_missing_batch_row_is_not_a_clean_chunk(self):
        self.model.missing_row = True
        out = self.svc.detect(_TEXT, enabled_categories=["Person"])
        self.assertTrue(out["degraded"])
        self.assertEqual(out["degraded_categories"], ["Person"])

    def test_partial_scan_is_retried_instead_of_cached_as_complete(self):
        redis = FakeRedis()
        with patch("app.services.pii.cache._cache_redis", return_value=redis):

            async def scan():
                return await self.svc.detect_async(_TEXT, enabled_categories=["Person"])

            first = asyncio.run(scan())
            self.assertTrue(first["degraded"])
            self.assertFalse(redis.store)
            mark_ready(self.svc, FakeGliner(["Sanne"]))
            second = asyncio.run(scan())
            self.assertFalse(second["degraded"])
            self.assertEqual(second["scan_stats"]["cache"], "miss")
            self.assertTrue(redis.store)

    def test_a_tolerated_gap_is_also_retried(self):
        redis = FakeRedis()
        with (
            patch("app.services.pii.cache._cache_redis", return_value=redis),
            patch.object(settings, "pii_degrade_on_partial_group_failure", False),
            self.assertLogs("guard.pii", level="ERROR"),
        ):
            result = asyncio.run(
                self.svc.detect_async(_TEXT, enabled_categories=["Person"])
            )
        self.assertFalse(result["degraded"])
        self.assertEqual(result["degraded_categories"], ["Person"])
        self.assertFalse(redis.store)

    def test_partial_failure_override_does_not_change_other_deployments(self):
        strict = engine_fingerprint_digest()
        with patch.object(settings, "pii_degrade_on_partial_group_failure", False):
            self.assertNotEqual(engine_fingerprint_digest(), strict)
            with self.assertLogs("guard.pii", level="ERROR"):
                partial = self.svc.detect(_TEXT, enabled_categories=["Person"])
                complete_loss = self.svc.detect(_MARKER, enabled_categories=["Person"])
        self.assertFalse(partial["degraded"])
        self.assertTrue(complete_loss["degraded"])
        self.assertEqual(complete_loss["degraded_reason"], "gliner_predict_failed")
