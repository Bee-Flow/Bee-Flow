"""Measure chat wait during a document scan. Run from guard-service with
python -m scripts.bench_chat in an offline environment with local weights.

Use the same CPU quota and model on both revisions. Output is diagnostic:
timing depends on the machine, whereas the known address must always match.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
from statistics import median
from time import perf_counter
from unittest.mock import patch

_CHAT = (
    "Stuur het overzicht van de openstaande acties uit versie 70 per e-mail "
    "naar het fictieve contact proef70@example.invalid."
)
_DOCUMENT = (
    "Geef aan welke acties na het werkoverleg nog openstaan en voeg per onderwerp "
    "een beknopt voorstel voor het vervolg toe. "
    * 32
    + "Mail het verslag aan document@example.invalid."
)


async def _scan(service, text):
    start = perf_counter()
    result = await service.detect_async(text, confidence_threshold=0.7)
    elapsed = (perf_counter() - start) * 1000
    stats = result["scan_stats"]
    if result.get("degraded") or result.get("degraded_categories"):
        raise RuntimeError("Incomplete scan")
    if stats["cache"] != "bypass" or not stats["passes"]:
        raise RuntimeError("Expected uncached model work")
    address = text.split()[-1].removesuffix(".")
    if not any(
        item["category"] == "Email"
        and item["offset"] == text.index(address)
        and item["length"] == len(address)
        for item in result["entities"]
    ):
        raise RuntimeError("Incorrect email detection or offsets")
    return {
        "ms": round(elapsed, 2),
        "chars": len(text),
        "passes": stats["passes"],
        "workers": stats["workers"],
        "admission_ms": stats["sem_wait_ms"],
    }


async def _mixed(service):
    """Start the short request when the first document pass enters inference."""
    loop = asyncio.get_running_loop()
    started = asyncio.Event()
    predict = service._locked_predict

    def signal(*args, **kwargs):
        loop.call_soon_threadsafe(started.set)
        return predict(*args, **kwargs)

    async with asyncio.TaskGroup() as tasks:
        with patch.object(service, "_locked_predict", signal):
            document = tasks.create_task(_scan(service, _DOCUMENT))
            # Also wake if a backend completes without entering inference.
            document.add_done_callback(lambda _: started.set())
            await started.wait()
        if document.done():
            raise RuntimeError("No overlap with the document scan")
        chat = await _scan(service, _CHAT)
        first = not document.done()
    return {"chat": chat, "document": document.result(), "chat_first": first}


async def measure(service, samples, rounds):
    initial = await asyncio.gather(_scan(service, _CHAT), _scan(service, _CHAT))
    solo = sorted([(await _scan(service, _CHAT))["ms"] for _ in range(samples)])
    mixed = [await _mixed(service) for _ in range(rounds)]
    return {
        "first_pair": initial,
        "solo": {
            "samples": samples,
            "median_ms": median(solo),
            "p95_ms": solo[math.ceil(0.95 * samples) - 1],
        },
        "during_document_ms": median(row["chat"]["ms"] for row in mixed),
        "document_ms": median(row["document"]["ms"] for row in mixed),
        "rounds": mixed,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=30, help="solo chat scans")
    parser.add_argument("--rounds", type=int, default=4, help="overlapping scan pairs")
    args = parser.parse_args()
    if min(args.samples, args.rounds) < 1:
        parser.error("Use positive sample and round counts")

    # Set these only in the standalone process, before importing settings.
    os.environ.update(HF_HUB_OFFLINE="1", GUARD_PII_CACHE_TTL_SECONDS="0")
    from app.config import settings
    from app.services.pii import get_pii_service

    service = get_pii_service()
    start = perf_counter()
    service.load(settings.pii_model)
    load_ms = round((perf_counter() - start) * 1000, 2)
    if not service.ready:
        raise SystemExit("Local detector unavailable. Check the model and tokenizer.")
    result = asyncio.run(measure(service, args.samples, args.rounds))
    result.update(
        backend=service.backend,
        load_ms=load_ms,
        concurrency=settings.pii_max_concurrency,
        workers=service._predict_workers,
    )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
