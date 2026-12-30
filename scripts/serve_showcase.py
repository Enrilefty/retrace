"""Serve disposable, realistic runs for README and website screenshots.

Every run is executed by the real engine against a temporary database. Used by
scripts/capture_readme_screenshots.mjs; no existing database is touched.
"""

import asyncio
import tempfile
from pathlib import Path

from retrace import Engine, RetryPolicy, Store, Task, Workflow
from retrace.demo import workflow as indexing
from retrace.server import serve

PORT = 7763


def step(seconds, output):
    async def run(ctx):
        await asyncio.sleep(seconds)
        return output

    return run


async def charge_cards(ctx):
    await asyncio.sleep(0.2)
    raise ConnectionError("payments sandbox returned 503 Service Unavailable")


async def decision(ctx):
    return ctx.signal


ORDERS = Workflow(
    "order-settlement",
    (
        Task("extract", step(0.12, {"rows": 128, "source": "orders.csv"})),
        Task("validate", step(0.08, {"valid": 128, "rejected": 0}), needs=("extract",)),
        Task("tax", step(0.3, {"total_cents": 30720}), needs=("validate",)),
        Task(
            "charge_cards",
            charge_cards,
            needs=("validate",),
            retry=RetryPolicy(max_attempts=3, initial_delay=0.15),
        ),
        Task("receipts", step(0.05, {"sent": 128}), needs=("tax", "charge_cards")),
        Task("report", step(0.05, {}), needs=("receipts",)),
    ),
)
RELEASE = Workflow(
    "release-train",
    (
        Task("build", step(0.25, {"artifact": "app-2.4.0.tar.gz"})),
        Task("test", step(0.35, {"passed": 412, "failed": 0}), needs=("build",)),
        Task("approval", decision, needs=("test",), wait_for="approval"),
        Task("publish", step(0.1, {"published": True}), needs=("approval",)),
    ),
)
NIGHTLY = Workflow(
    "nightly-backup",
    (
        Task("snapshot", step(0.2, {"size_mb": 412})),
        Task("upload", step(0.3, {"uploaded": True}), needs=("snapshot",)),
        Task("verify", step(0.1, {"checksum": "ok"}), needs=("upload",)),
    ),
)


async def populate(path):
    with Store(path) as store:
        engine = Engine(store)
        for day in (26, 27, 28):
            await engine.resume(NIGHTLY, store.create(NIGHTLY, run_id=f"nightly-2026-12-{day}"))
        await engine.resume(indexing, store.create(indexing, {"crash": False}, run_id="docs-318"))
        release = store.create(RELEASE, {"tag": "v2.4.0", "channel": "stable"}, run_id="release-42")
        await engine.resume(RELEASE, release)
        orders = store.create(ORDERS, {"batch": "2026-12-29"}, run_id="orders-2041")
        await engine.resume(ORDERS, orders)
        store.create(ORDERS, {"batch": "2026-12-30"}, run_id="orders-2042")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        path = str(Path(directory, "showcase.db"))
        asyncio.run(populate(path))
        serve(path, PORT)
