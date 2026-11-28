"""FastAPI app: guest chat, team dashboards, replay. Run: uvicorn app.main:app --reload (from backend/)."""
import logging
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlmodel import Session

from .api import guest, ops, partner, replay, team_tools
from .db import create_all, engine
from .events import background_loop
from .models import ClockState

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


def _schema_current(s: Session) -> bool:
    """A database from an older version lacks new columns: then the simulation is rebuilt from the data pack."""
    from sqlalchemy import text
    try:
        s.exec(text("SELECT owner_teams FROM knowledge LIMIT 1"))
        s.exec(text("SELECT partner_status FROM job LIMIT 1"))
        return True
    except Exception:
        s.rollback()
        return False


@asynccontextmanager
async def lifespan(_app: FastAPI):
    create_all()
    with Session(engine) as s:
        if not _schema_current(s) or s.get(ClockState, 1) is None:
            from .seed import seed
            seed()
        from . import settings as cfg
        from .partners import seed_credentials
        cfg.seed_defaults(s)  # adds settings to databases created before settings existed
        seed_credentials(s)   # partner portal accounts (prototype passwords)
        s.commit()
    stop = threading.Event()
    t = threading.Thread(target=background_loop, args=(stop,), daemon=True)
    t.start()
    yield
    stop.set()


app = FastAPI(title="Arbio · Guest Problem → Fixed", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])
UI_VERSION = "2"


@app.middleware("http")
async def drop_stale_frontend(request, call_next):
    """An old cached frontend calls the API without the current UI header: ask the browser to clear its cache,
    so the next reload loads the current pages (the page shell itself is sent with no-store from now on)."""
    response = await call_next(request)
    from_browser = "mozilla" in request.headers.get("user-agent", "").lower()
    if request.url.path.startswith("/api/") and from_browser and request.headers.get("x-fixdesk-ui") != UI_VERSION:
        response.headers["Clear-Site-Data"] = '"cache"'
    return response


app.include_router(guest.router)
app.include_router(ops.router)
app.include_router(replay.router)
app.include_router(team_tools.router)
app.include_router(partner.router)


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    """Serve the built frontend (frontend/dist) if present; checked per request so a later build just works."""
    if path.startswith("api/"):
        raise HTTPException(404)
    root = FRONTEND_DIST.resolve()
    f = (root / path).resolve()
    if path and f.is_file() and root in f.parents and f.name != "index.html":
        # hashed bundles never change; everything else is revalidated
        immutable = f.parent.name == "assets"
        return FileResponse(f, headers={"Cache-Control": "public, max-age=31536000, immutable" if immutable else "no-cache"})
    index = root / "index.html"
    if not index.exists():
        raise HTTPException(404, "Frontend not built: run `npm run build` in frontend/ (or use `npm run dev`).")
    # the page shell must never be cached, or a new build keeps showing the old app
    return FileResponse(index, headers={"Cache-Control": "no-store"})
