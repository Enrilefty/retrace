"""Mermaid flowcharts of workflow definitions and recorded runs."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

_COLORS = {
    "succeeded": "fill:#eaf4e7,stroke:#72a34c,color:#1f3b2b",
    "running": "fill:#e8f3f7,stroke:#4d9ab8,color:#1b3541",
    "retrying": "fill:#fbf1d8,stroke:#ca9e3a,color:#3b3119",
    "waiting": "fill:#f6f1fb,stroke:#a27acb,color:#2a2436",
    "failed": "fill:#fbece7,stroke:#d68d72,color:#43261f",
    "blocked": "fill:#fbece7,stroke:#d68d72,color:#43261f,stroke-dasharray:4",
    "cancelled": "fill:#f0ecf4,stroke:#8e7a9e,color:#322b3b",
    "pending": "fill:#f0f2ed,stroke:#a5a4a0,color:#2a3833",
}


def mermaid(manifest: Mapping[str, Any], statuses: Mapping[str, str] | None = None) -> str:
    """Render a workflow manifest, optionally labelled with each task's status.

    Statuses appear as text as well as color. Signal gates are drawn as hexagons.
    Inputs, outputs, and errors are never included.
    """
    tasks = manifest["tasks"]
    # Task names such as "end" are Mermaid keywords, so nodes use generated IDs.
    ids = {task["name"]: f"t{index}" for index, task in enumerate(tasks)}
    lines = ["flowchart LR"]
    for task in tasks:
        label = task["name"]
        if task.get("wait_for"):
            label += f"<br/>waits for {task['wait_for']}"
        status = None if statuses is None else statuses[task["name"]]
        if status is not None:
            label += f"<br/>{status}"
        shape = f'{{{{"{label}"}}}}' if task.get("wait_for") else f'["{label}"]'
        lines.append(f"    {ids[task['name']]}{shape}" + (f":::{status}" if status else ""))
    lines.extend(
        f"    {ids[dependency]} --> {ids[task['name']]}"
        for task in tasks
        for dependency in task["needs"]
    )
    if statuses is not None:
        lines.extend(
            f"    classDef {status} {_COLORS[status]}"
            for status in _COLORS
            if status in statuses.values()
        )
    return "\n".join(lines)
