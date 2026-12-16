"""
Moves the data from Supabase to the Azure database. Run once, at the switch.

1. Create the tables with setup_db.py.
2. Run this in Supabase (SQL Editor) and save the result as export.json:

     select json_build_object(
       'board_meta',   (select json_agg(t) from public.board_meta t),
       'assignments',  (select json_agg(t) from public.assignments t),
       'workload_log', (select json_agg(t) from public.workload_log t),
       'inbox_snapshots', (select json_agg(t) from public.inbox_snapshots t)
     );

3. Upload export.json to /home in the App Service, and run in its SSH window:

     python backend/import_supabase.py /home/export.json
     rm /home/export.json

Rows that already exist in Azure (same id or same date) are replaced by the
rows from Supabase. Everything happens in one transaction: all or nothing.
export.json contains names and absence. Never commit it.
"""

import json
import os
import sys

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

# table -> (key columns, columns)
TABLES = {
    "board_meta": ("id", [
        "id", "title", "comments", "email_counts", "ooo_status", "planned_ooo",
        "workload_color", "coordinator", "coordinator_date", "updated_at"]),
    "assignments": ("id", ["id", "person", "category", "active", "updated_at"]),
    "workload_log": ("log_date", [
        "log_date", "level", "email_total", "email_counts",
        "staff_available", "staff_total", "ooo_names", "updated_at"]),
    "inbox_snapshots": ("log_date, slot", [
        "log_date", "slot", "email_counts", "staffing", "counted", "updated_at"]),
}


def import_data(conn, data):
    for table, (key, columns) in TABLES.items():
        keys = key.split(", ")
        query = sql.SQL(
            "INSERT INTO {table} ({cols}) VALUES ({values}) ON CONFLICT ({key}) DO UPDATE SET {updates}"
        ).format(
            table=sql.Identifier(table),
            cols=sql.SQL(", ").join(map(sql.Identifier, columns)),
            values=sql.SQL(", ").join(sql.Placeholder() * len(columns)),
            key=sql.SQL(", ").join(map(sql.Identifier, keys)),
            updates=sql.SQL(", ").join(
                sql.SQL("{c} = EXCLUDED.{c}").format(c=sql.Identifier(c))
                for c in columns if c not in keys),
        )
        rows = data[table] or []
        for row in rows:
            conn.execute(query, [
                Jsonb(row[c]) if isinstance(row[c], (dict, list)) else row[c]
                for c in columns])
        total = conn.execute(
            sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))).fetchone()[0]
        print(f"{table}: {len(rows)} imported, {total} in the database now")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python import_supabase.py export.json")
    with open(sys.argv[1], encoding="utf-8") as file:
        exported = json.load(file)
    # Accept the result both as a bare object and as [{"json_build_object": {...}}]
    if isinstance(exported, list):
        exported = exported[0]
    exported = exported.get("json_build_object", exported)
    with psycopg.connect(os.environ["DATABASE_URL"]) as connection:
        import_data(connection, exported)
