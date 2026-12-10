"""
Workload Board - API + frontend in one app (Azure App Service)

- /api/health  : open, used by App Service to check the app is alive
- /api/...     : requires a valid Microsoft (Entra ID) login token
- /            : the built React frontend (the dist folder)

Configuration comes from App Service "Environment variables":
- DATABASE_URL      (required) PostgreSQL connection string
- AZURE_TENANT_ID   (optional, default Alfa Laval tenant)
- AZURE_CLIENT_ID   (optional, default Workload Board app registration)
- STATIC_DIR        (optional, default ./dist next to this file)
"""

import os
from datetime import datetime, date
from pathlib import Path
from zoneinfo import ZoneInfo

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from fastapi import APIRouter, Depends, FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from auth import require_user

# Must match src/lib/constants.js
PEOPLE = ["Charlotte", "Christian", "Claus", "Jesper", "JiHye",
          "Lasse", "Marianne", "Marta", "Sonja", "Laura"]
CATEGORIES = ["Adriatic", "Americas", "Europe", "MiddleEast", "Nordic",
              "Shipserv", "Aalborg", "OSP", "Ticket", "Kits", "Own"]
LEVEL_FROM_COLOR = {"#22c55e": 1, "#f59e0b": 2, "#ef4444": 3}
TZ = ZoneInfo("Europe/Copenhagen")

DATABASE_URL = os.environ["DATABASE_URL"]
STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parent / "dist"))

# No public API docs: the API is internal
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

# Everything on this router requires login
api = APIRouter(prefix="/api", dependencies=[Depends(require_user)])


def connect():
    return psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=10)


def next_coordinator(current, ooo):
    idx = PEOPLE.index(current) if current in PEOPLE else -1
    for i in range(1, len(PEOPLE) + 1):
        candidate = PEOPLE[(idx + i) % len(PEOPLE)]
        if not ooo.get(candidate):
            return candidate
    return current


def rollover(conn):
    """Daily reset + log of the finished day. Weekdays only."""
    now = datetime.now(TZ)
    today = now.date().isoformat()
    if now.weekday() >= 5:
        return

    # FOR UPDATE: two simultaneous requests cannot reset twice
    meta = conn.execute(
        "SELECT * FROM board_meta WHERE id = 'default' FOR UPDATE"
    ).fetchone()
    if meta is None or meta["coordinator_date"] == today:
        return

    prev = meta["coordinator_date"]
    ooo = meta["ooo_status"] or {}
    counts = meta["email_counts"] or {}
    level = LEVEL_FROM_COLOR.get(meta["workload_color"])

    # 1) Log the finished day, never weekends
    if prev and level and date.fromisoformat(prev).weekday() < 5:
        ooo_names = [p for p in PEOPLE if ooo.get(p)]
        conn.execute(
            """
            INSERT INTO workload_log
              (log_date, level, email_total, email_counts,
               staff_available, staff_total, ooo_names, updated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, now())
            ON CONFLICT (log_date) DO UPDATE SET
              level = EXCLUDED.level,
              email_total = EXCLUDED.email_total,
              email_counts = EXCLUDED.email_counts,
              staff_available = EXCLUDED.staff_available,
              staff_total = EXCLUDED.staff_total,
              ooo_names = EXCLUDED.ooo_names,
              updated_at = now()
            """,
            (prev, level, sum(int(v or 0) for v in counts.values()), Jsonb(counts),
             len(PEOPLE) - len(ooo_names), len(PEOPLE), Jsonb(ooo_names)),
        )

    # 2) Rotate coordinator and reset
    coordinator = next_coordinator(meta["coordinator"] or PEOPLE[0], ooo)
    conn.execute("UPDATE assignments SET active = false, updated_at = now() WHERE active")
    conn.execute(
        """
        UPDATE board_meta
        SET coordinator = %s, coordinator_date = %s,
            email_counts = %s, updated_at = now()
        WHERE id = 'default'
        """,
        (coordinator, today, Jsonb({c: 0 for c in CATEGORIES})),
    )


# ------------------------------------------------------------------
# Open endpoint
# ------------------------------------------------------------------

@app.get("/api/health")
def health():
    with connect() as conn:
        row = conn.execute("SELECT title FROM board_meta WHERE id = 'default'").fetchone()
    return {"status": "ok", "board": row["title"] if row else None}


# ------------------------------------------------------------------
# Endpoints that require login
# ------------------------------------------------------------------

@api.get("/board")
def get_board():
    with connect() as conn:
        rollover(conn)
        meta = conn.execute("SELECT * FROM board_meta WHERE id = 'default'").fetchone()
        rows = conn.execute("SELECT person, category, active FROM assignments").fetchall()

    assignments = {p: {c: False for c in CATEGORIES} for p in PEOPLE}
    for r in rows:
        if r["person"] in assignments and r["category"] in assignments[r["person"]]:
            assignments[r["person"]][r["category"]] = r["active"]

    return {
        "assignments": assignments,
        "title": meta["title"],
        "comments": {**{p: "" for p in PEOPLE}, **(meta["comments"] or {})},
        "emailCounts": {**{c: 0 for c in CATEGORIES}, **(meta["email_counts"] or {})},
        "oooStatus": {**{p: False for p in PEOPLE}, **(meta["ooo_status"] or {})},
        "workloadColor": meta["workload_color"],
        "coordinator": meta["coordinator"] or PEOPLE[0],
    }


class AssignmentIn(BaseModel):
    person: str
    category: str
    active: bool


@api.put("/assignments")
def put_assignment(body: AssignmentIn):
    if body.person not in PEOPLE or body.category not in CATEGORIES:
        raise HTTPException(400, "Unknown person or category")
    with connect() as conn:
        conn.execute(
            """
            INSERT INTO assignments (id, person, category, active, updated_at)
            VALUES (%s, %s, %s, %s, now())
            ON CONFLICT (id) DO UPDATE SET active = EXCLUDED.active, updated_at = now()
            """,
            (f"{body.person}-{body.category}", body.person, body.category, body.active),
        )
    return {"ok": True}


class MetaIn(BaseModel):
    title: str
    comments: dict
    emailCounts: dict
    oooStatus: dict
    workloadColor: str
    coordinator: str | None = None


@api.put("/meta")
def put_meta(body: MetaIn):
    with connect() as conn:
        conn.execute(
            """
            UPDATE board_meta
            SET title = %s, comments = %s, email_counts = %s, ooo_status = %s,
                workload_color = %s, coordinator = %s, updated_at = now()
            WHERE id = 'default'
            """,
            (body.title, Jsonb(body.comments), Jsonb(body.emailCounts),
             Jsonb(body.oooStatus), body.workloadColor, body.coordinator),
        )
    return {"ok": True}


app.include_router(api)

# ------------------------------------------------------------------
# Frontend: must be mounted LAST, so /api routes are matched first
# ------------------------------------------------------------------

if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="frontend")
