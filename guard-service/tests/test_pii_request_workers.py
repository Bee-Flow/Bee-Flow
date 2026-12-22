"""A new request thread must not build a fresh model tokenizer mid-scan."""

from __future__ import annotations

import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from app.config import settings
from app.services.pii import PiiService, _ThreadLocalTokenizer
from app.services.pii.inference import _scan_workers
from app.services.pii.model_loading import _pool_capacity
from app.services.pii.scan_stats import _Timings
from fakes import FakeTokenizer


class TrackingModel:
    """Like GLiNER, both prediction entry points use the service's tokenizer."""

    def __init__(self, tokenizer):
        self.tokenizer = tokenizer
        self.calls = []

    def predict_entities(self, text, labels, **kwargs):
        self.tokenizer(text)
        self.calls.append(text)
        return [{"text": text}]

    def inference(self, texts, labels, **kwargs):
        return [self.predict_entities(t, labels) for t in texts]


def unit(i):
    return (0, ["person"], 0.1, [str(i)], [0], i)


class ScanCapacityTests(unittest.TestCase):
    def test_multi_chunk_scans_leave_room_when_other_requests_can_run(self):
        document = [unit(i) for i in range(10)]
        one_chunk = [unit(0) for _ in range(5)]
        with patch.object(settings, "pii_max_concurrency", 2):
            self.assertEqual(_scan_workers(4, one_chunk), 4)
            self.assertEqual(_scan_workers(4, document), 2)
            self.assertEqual(_scan_workers(4, [unit(0)]), 1)
            self.assertEqual(_scan_workers(2, document), 2)
            self.assertEqual(_scan_workers(1, document), 1)
        with patch.object(settings, "pii_max_concurrency", 1):
            self.assertEqual(_scan_workers(4, document), 4)


class RequestWorkerTests(unittest.TestCase):
    def setUp(self):
        # Exercise the real prediction and warm-up paths without changing the
        # singleton used by other tests.
        svc = object.__new__(PiiService)
        svc._lock_mode = "tokenizer"
        svc._inference_lock = threading.Lock()
        svc._predict_workers = 2
        svc._predict_pool = ThreadPoolExecutor(max_workers=2)
        self.addCleanup(svc._predict_pool.shutdown)
        svc._text_token_budget = 20
        svc._overlap_tokens = 2
        svc._tokenizer = _ThreadLocalTokenizer(FakeTokenizer)
        svc._model = TrackingModel(svc._tokenizer)
        svc._prime_workers("warm-up")
        self.assertEqual(svc._tokenizer._instances, 3)
        svc._model.calls.clear()
        self.svc = svc

    def test_new_request_threads_use_the_warm_workers(self):
        svc = self.svc

        def check_one(i):
            if i == 0:
                return svc._locked_chunk("a short chat")
            if i == 1:
                return svc._locked_prompt_width(["project name"])
            outcomes, workers = svc._run_scan_units([unit(i)], _Timings())
            self.assertEqual(workers, 1)
            return outcomes

        # A new executor for each call reproduces a thread that has never
        # seen the model. Check each path in isolation, including one pass.
        for i, expected in enumerate(
            [[(0, "a short chat")], 4, [([[{"text": "2"}]], None)]]
        ):
            with self.subTest(path=i), ThreadPoolExecutor(1) as request:
                self.assertEqual(request.submit(check_one, i).result(5), expected)
                self.assertEqual(svc._tokenizer._instances, 3)

    def test_single_pass_mode_primes_both_request_slots_without_fan_out(self):
        svc = self.svc
        svc._predict_workers = 1
        with patch.object(settings, "pii_max_concurrency", 2):
            self.assertEqual(_pool_capacity(1), 2)
            self.assertEqual(_pool_capacity(4), 4)
            # Replace the proxy after setup so neither pool thread has
            # a local tokenizer yet.
            svc._tokenizer = _ThreadLocalTokenizer(FakeTokenizer)
            svc._model = TrackingModel(svc._tokenizer)
            svc._prime_workers("warm-up")
            self.assertEqual(svc._tokenizer._instances, 3)
            result, used = svc._run_scan_units([unit(1), unit(2)], _Timings())
            self.assertEqual(used, 1)
            self.assertEqual([r[0][0][0]["text"] for r in result], ["1", "2"])
            self.assertEqual(svc._tokenizer._instances, 3)

    def test_long_scan_leaves_room_for_a_short_chat_and_preserves_order(self):
        svc = self.svc
        started = threading.Barrier(3)
        resume = threading.Event()
        queued = threading.Event()
        original = svc._model.inference
        submit = svc._predict_pool.submit

        def pause_first_two(texts, labels, **kwargs):
            if texts[0] in ("0", "1"):
                started.wait(5)
                resume.wait(5)
            return original(texts, labels, **kwargs)

        def watch_submit(call, *args, **kwargs):
            future = submit(call, *args, **kwargs)
            if threading.current_thread().name.startswith("chat-"):
                queued.set()
            return future

        svc._model.inference = pause_first_two
        svc._predict_pool.submit = watch_submit
        with (
            ThreadPoolExecutor(1) as docs,
            ThreadPoolExecutor(1, thread_name_prefix="chat-") as chat,
        ):
            doc = docs.submit(
                svc._run_scan_units, [unit(i) for i in range(40)], _Timings()
            )
            try:
                started.wait(5)
                short = chat.submit(svc._run_scan_units, [unit(99)], _Timings())
                self.assertTrue(queued.wait(5))
            finally:
                resume.set()
            self.assertEqual(short.result(5)[0], [([[{"text": "99"}]], None)])
            results, workers = doc.result(5)
        self.assertEqual(workers, 2)
        self.assertEqual(results, [([[{"text": str(i)}]], None) for i in range(40)])
        self.assertEqual(len(svc._model.calls), 41)
        self.assertLess(svc._model.calls.index("99"), 40)
        self.assertEqual(svc._tokenizer._instances, 3)
