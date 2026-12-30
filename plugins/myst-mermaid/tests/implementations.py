"""The two forms of the plugin, as commands the tests can run."""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parents[1]

PYTHON = [sys.executable, str(PLUGIN_DIR / "plugin.py")]
JAVASCRIPT = ["node", str(PLUGIN_DIR / "plugin.mjs")]

IMPLEMENTATIONS = [
    pytest.param(PYTHON, id="plugin.py"),
    pytest.param(
        JAVASCRIPT,
        id="plugin.mjs",
        marks=pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed"),
    ),
]
