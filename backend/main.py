"""
Workload Board - API + frontend in one app (Azure App Service)

- /api/health  : open, used by App Service to check the app is alive
- /api/...     : requires a valid Microsoft (Entra ID) login token
- /            : the built React frontend (the dist folder)

Configuration comes from App Service "Environment variables":
- DATABASE_URL      (required) PostgreSQL connection string
- STATS_VIEWERS     (optional) comma-separated emails that may see the statistics.
                    Empty or missing = nobody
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
from psycopg import sql
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr

from auth import require_user

# Must match src/lib/constants.js
PEOPLE = ["Charlotte", "Christian", "Claus", "Jesper", "JiHye",
          "Lasse", "Marianne", "Marta", "Sonja", "Laura"]
CATEGORIES = ["Adriatic", "Americas", "Europe", "MiddleEast", "Nordic",
              "Shipserv", "Aalborg", "OSP", "Ticket", "Kits", "Own"]
LEVEL_FROM_COLOR = {"#22c55e": 1, "#f59e0b": 2, "#ef4444": 3}
TZ = ZoneInfo("Europe/Copenhagen")

DATABASE_URL = os.environ["DATABASE_URL"]
STATS_VIEWERS = {
    email.strip().lower()
    for email in os.environ.get("STATS_VIEWERS", "").split(",")
    if email.strip()
}
STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parent / "dist"))

# No public API docs: the API is internal
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

# Everything on this router requires login
api = APIRouter(prefix="/api", dependencies=[Depends(require_user)])


def connect():
    return psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=10)


def away_on(day, ooo, planned):
    """Who is away on a date (YYYY-MM-DD): marked OOO or planned absence.
    Must match awayOn() in src/lib/absence.js"""
    return {
        person: bool(ooo.get(person)) or any(
            period["from"] <= day <= period["to"] for period in planned.get(person) or [])
        for person in PEOPLE
    }


def next_coordinator(current, ooo):
    idx = PEOPLE.index(current) if current in PEOPLE else -1
    for i in range(1, len(PEOPLE) + 1):
        candidate = PEOPLE[(idx + i) % len(PEOPLE)]
        if not ooo.get(candidate):
            return candidate
    return current


def reset_board(conn):
    """Clears all assignments and email counts. Comments and OOO are kept."""
    conn.execute("UPDATE assignments SET active = false, updated_at = now() WHERE active")
    conn.execute(
        "UPDATE board_meta SET email_counts = %s, updated_at = now() WHERE id = 'default'",
        (Jsonb({c: 0 for c in CATEGORIES}),),
    )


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
    planned = meta["planned_ooo"] or {}
    counts = meta["email_counts"] or {}
    level = LEVEL_FROM_COLOR.get(meta["workload_color"])

    # 1) Log the finished day, never weekends
    if prev and level and date.fromisoformat(prev).weekday() < 5:
        away = away_on(prev, ooo, planned)
        ooo_names = [p for p in PEOPLE if away[p]]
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
            (prev, level, sum(int(counts.get(c) or 0) for c in CATEGORIES), Jsonb(counts),
             len(PEOPLE) - len(ooo_names), len(PEOPLE), Jsonb(ooo_names)),
        )

    # 2) Rotate coordinator and reset
    coordinator = next_coordinator(
        meta["coordinator"] or PEOPLE[0], away_on(today, ooo, planned))
    reset_board(conn)
    conn.execute(
        "UPDATE board_meta SET coordinator = %s, coordinator_date = %s WHERE id = 'default'",
        (coordinator, today),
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
        "plannedOoo": {**{p: [] for p in PEOPLE}, **(meta["planned_ooo"] or {})},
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


class MetaPatch(BaseModel):
    # Unknown fields are rejected, so an outdated browser tab can never
    # overwrite comments, counts or OOO for everyone
    model_config = ConfigDict(extra="forbid")
    workloadColor: str | None = None
    coordinator: str | None = None


@api.patch("/meta")
def patch_meta(body: MetaPatch):
    if body.workloadColor is not None and body.workloadColor not in LEVEL_FROM_COLOR:
        raise HTTPException(400, "Unknown workload color")
    if body.coordinator is not None and body.coordinator not in PEOPLE:
        raise HTTPException(400, "Unknown person")
    with connect() as conn:
        conn.execute(
            """
            UPDATE board_meta
            SET workload_color = COALESCE(%s, workload_color),
                coordinator = COALESCE(%s, coordinator),
                updated_at = now()
            WHERE id = 'default'
            """,
            (body.workloadColor, body.coordinator),
        )
    return {"ok": True}


# Field in the API -> (column, allowed keys, value type)
META_MAPS = {
    "comments": ("comments", PEOPLE, str),
    "emailCounts": ("email_counts", CATEGORIES + ["ticketFiltering"], int),
    "oooStatus": ("ooo_status", PEOPLE, bool),
    "plannedOoo": ("planned_ooo", PEOPLE, list),
}


class Period(BaseModel):
    """Planned absence. Dates only, never the reason."""
    model_config = ConfigDict(extra="forbid")
    start: date = Field(alias="from")
    to: date


class ValueIn(BaseModel):
    value: StrictBool | StrictInt | StrictStr | list[Period]


@api.put("/meta/{field}/{key}")
def put_meta_entry(field: str, key: str, body: ValueIn):
    """Saves one value. The database merges it into the existing ones in a
    single statement, so simultaneous users never overwrite each other."""
    if field not in META_MAPS:
        raise HTTPException(404, "Unknown field")
    column, keys, value_type = META_MAPS[field]
    if key not in keys:
        raise HTTPException(400, "Unknown person or category")
    value = body.value
    # type() and not isinstance(): in Python, True is also an int
    if type(value) is not value_type or (value_type is int and not 0 <= value <= 1_000_000):
        raise HTTPException(400, "Invalid value")
    if value_type is list:
        if len(value) > 100 or any(period.start > period.to for period in value):
            raise HTTPException(400, "Invalid value")
        value = [{"from": p.start.isoformat(), "to": p.to.isoformat()} for p in value]
    with connect() as conn:
        conn.execute(
            sql.SQL(
                "UPDATE board_meta SET {col} = COALESCE({col}, '{{}}'::jsonb) || %s, "
                "updated_at = now() WHERE id = 'default'"
            ).format(col=sql.Identifier(column)),
            (Jsonb({key: value}),),
        )
    return {"ok": True}


@api.post("/reset")
def post_reset():
    with connect() as conn:
        reset_board(conn)
    return {"ok": True}


# ------------------------------------------------------------------
# Statistics: only for the people in STATS_VIEWERS
# ------------------------------------------------------------------

def can_view_stats(request: Request) -> bool:
    return (request.state.user or "").lower() in STATS_VIEWERS


@api.get("/me")
def get_me(request: Request):
    return {"user": request.state.user, "canViewStats": can_view_stats(request)}


@api.get("/stats")
def get_stats(request: Request):
    if not can_view_stats(request):
        raise HTTPException(403, "No access to statistics")
    # ooo_names is left out on purpose: the statistics show staffing, not people
    with connect() as conn:
        return conn.execute(
            """
            SELECT log_date, level, email_total, email_counts, staff_available, staff_total
            FROM workload_log ORDER BY log_date
            """
        ).fetchall()


@api.get("/stats/inboxes")
def get_inbox_snapshots(request: Request):
    if not can_view_stats(request):
        raise HTTPException(403, "No access to statistics")
    with connect() as conn:
        return conn.execute(
            """
            SELECT log_date, slot, email_counts, staffing, counted, spread
            FROM inbox_snapshots ORDER BY log_date
            """
        ).fetchall()


app.include_router(api)

# ------------------------------------------------------------------
# Frontend: must be mounted LAST, so /api routes are matched first
# ------------------------------------------------------------------

if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="frontend")
