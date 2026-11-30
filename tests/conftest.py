"""Keep auxiliary database collections isolated in every backend test."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "devtools"))
from memory_db import MemoryDatabase


@pytest.fixture(autouse=True)
def isolate_database(monkeypatch):
    # Existing suites still provide their own entries/roster stores. Service
    # reports additionally use main.db, even in older mocked report suites.
    import main

    monkeypatch.setattr(main, "db", MemoryDatabase())
