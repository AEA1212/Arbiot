from contextlib import contextmanager

from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine

from .config import DB_PATH

engine = create_engine(f"sqlite:///{DB_PATH}", connect_args={"check_same_thread": False, "timeout": 30})


@event.listens_for(engine, "connect")
def _pragmas(dbapi_conn, _):
    cur = dbapi_conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL")
    cur.execute("PRAGMA foreign_keys=OFF")
    cur.close()


def create_all():
    from . import models  # noqa: F401

    SQLModel.metadata.create_all(engine)


def drop_all():
    from . import models  # noqa: F401

    SQLModel.metadata.drop_all(engine)


@contextmanager
def session_scope():
    with Session(engine, expire_on_commit=False) as s:
        try:
            yield s
            s.commit()
        except Exception:
            s.rollback()
            raise


def get_session():
    with Session(engine, expire_on_commit=False) as s:
        yield s
