"""
Creates the tables from schema.sql in the database in DATABASE_URL.
Safe to run again: existing data is kept.

Run it in the App Service SSH window:  python backend/setup_db.py
"""

import os
from pathlib import Path

import psycopg

schema = (Path(__file__).resolve().parent / "schema.sql").read_text(encoding="utf-8")

with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=10) as conn:
    conn.execute(schema)
    for table in ("assignments", "board_meta", "workload_log", "inbox_snapshots"):
        count = conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
        print(f"{table}: OK, {count} rows")
