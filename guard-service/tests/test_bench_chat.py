"""Exercise the local benchmark without loading weights or relying on wall time."""

import asyncio
import json
import unittest
from unittest.mock import AsyncMock, Mock

from scripts import bench_chat


def result_for(text):
    address = text.split()[-1].removesuffix(".")
    return {
        "scan_stats": {
            "cache": "bypass",
            "passes": 20 if text == bench_chat._DOCUMENT else 5,
            "workers": 2,
            "sem_wait_ms": 0.1,
        },
        "entities": [
            {
                "category": "Email",
                "offset": text.index(address),
                "length": len(address),
            }
        ],
    }


class ChatBenchmarkTests(unittest.IsolatedAsyncioTestCase):
    async def test_measures_real_overlap_without_printing_text(self):
        service = Mock()
        predict = service._locked_predict
        document_started = asyncio.Event()
        chat_done = asyncio.Event()

        async def scan(text, **_kwargs):
            if text == bench_chat._DOCUMENT:
                document_started.set()
                await asyncio.to_thread(service._locked_predict)
                await chat_done.wait()
            elif document_started.is_set():
                self.assertIs(service._locked_predict, predict)
                chat_done.set()
            return result_for(text)

        service.detect_async = AsyncMock(side_effect=scan)
        data = await asyncio.wait_for(bench_chat.measure(service, 3, 1), timeout=5)
        self.assertEqual(service.detect_async.await_count, 7)
        self.assertEqual(len(data["first_pair"]), 2)
        self.assertEqual(data["solo"]["samples"], 3)
        self.assertTrue(data["rounds"][0]["chat_first"])
        self.assertNotIn("example.invalid", json.dumps(data))

    async def test_rejects_an_invalid_or_unrepresentative_measurement(self):
        for invalid in (
            {"degraded": True},
            {"degraded_categories": ["Person"]},
            {"scan_stats": {"cache": "hit"}},
            {"scan_stats": {"cache": "bypass", "passes": 0}},
            {"entities": [{"category": "Email", "offset": 1, "length": 1}]},
        ):
            with self.subTest(invalid=invalid):
                answer = result_for(bench_chat._CHAT) | invalid
                service = Mock(detect_async=AsyncMock(return_value=answer))
                with self.assertRaises(RuntimeError):
                    await bench_chat._scan(service, bench_chat._CHAT)

    async def test_a_document_without_model_work_does_not_hang(self):
        service = Mock(
            detect_async=AsyncMock(return_value=result_for(bench_chat._DOCUMENT))
        )
        with self.assertRaises(ExceptionGroup) as exc:
            await asyncio.wait_for(bench_chat._mixed(service), timeout=5)
        self.assertRegex(str(exc.exception.exceptions[0]), "No overlap")
