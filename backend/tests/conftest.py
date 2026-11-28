import os
import sys
import tempfile
from pathlib import Path

# isolated DB, no LLM calls: every agent falls back to its safe handover path
os.environ["ARBIO_DB"] = str(Path(tempfile.mkdtemp()) / "test.db")
os.environ["ARBIO_LLM"] = "0"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402
from sqlmodel import Session  # noqa: E402


@pytest.fixture()
def s():
    from app.db import engine
    from app.seed import seed
    engine.dispose()
    seed()
    with Session(engine, expire_on_commit=False) as session:
        yield session
