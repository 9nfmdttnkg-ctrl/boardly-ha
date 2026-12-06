"""Boardly - a small self-hosted, monday.com-style work board.

Run:  python app.py      then open http://127.0.0.1:5000
Data is stored in boards.db (SQLite) next to this file.
"""
import json
import os
import sqlite3

from flask import Flask, g, jsonify, request, send_from_directory

HERE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("BOARDLY_DB", os.path.join(HERE, "boards.db"))

app = Flask(__name__, static_folder=None)
ASSETS = {"app.js", "style.css"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS boards(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, position INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS groups(
  id INTEGER PRIMARY KEY, board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL, color TEXT DEFAULT '#579bfc', position INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS columns(
  id INTEGER PRIMARY KEY, board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL, type TEXT NOT NULL, settings TEXT DEFAULT '{}', position INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY, board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL, position INTEGER DEFAULT 0, archived INTEGER DEFAULT 0,
  vals TEXT DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS automations(
  id INTEGER PRIMARY KEY, board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  column_id INTEGER NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  value TEXT NOT NULL, action TEXT NOT NULL, target_group_id INTEGER);
"""

STATUS_LABELS = [
    {"name": "Working on it", "color": "#fdab3d"},
    {"name": "Done", "color": "#00c875"},
    {"name": "Stuck", "color": "#df2f4a"},
]
PRIORITY_LABELS = [
    {"name": "Critical", "color": "#333333"},
    {"name": "High", "color": "#401694"},
    {"name": "Medium", "color": "#5559df"},
    {"name": "Low", "color": "#579bfc"},
]
COLUMN_TYPES = {"status", "priority", "text", "number", "date", "person", "checkbox"}


# ----------------------------------------------------------------- database
def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.executescript(SCHEMA)
    conn.commit()
    conn.close()


def next_pos(table, where, args):
    row = db().execute(f"SELECT COALESCE(MAX(position), -1) + 1 AS n FROM {table} WHERE {where}", args).fetchone()
    return row["n"]


def column_defaults(ctype):
    if ctype == "status":
        return {"labels": STATUS_LABELS}
    if ctype == "priority":
        return {"labels": PRIORITY_LABELS}
    return {}


def make_column(board_id, name, ctype):
    stored_type = "status" if ctype == "priority" else ctype
    cur = db().execute(
        "INSERT INTO columns(board_id,name,type,settings,position) VALUES(?,?,?,?,?)",
        (board_id, name, stored_type, json.dumps(column_defaults(ctype)),
         next_pos("columns", "board_id=?", (board_id,))),
    )
    return cur.lastrowid


def make_group(board_id, name, color="#579bfc"):
    cur = db().execute(
        "INSERT INTO groups(board_id,name,color,position) VALUES(?,?,?,?)",
        (board_id, name, color, next_pos("groups", "board_id=?", (board_id,))),
    )
    return cur.lastrowid


def make_item(board_id, group_id, name, vals=None):
    cur = db().execute(
        "INSERT INTO items(board_id,group_id,name,position,vals) VALUES(?,?,?,?,?)",
        (board_id, group_id, name, next_pos("items", "group_id=?", (group_id,)), json.dumps(vals or {})),
    )
    return cur.lastrowid


def place_item(item_id, group_id, before_id):
    """Put item into group, directly before `before_id` (or at the end)."""
    ids = [r["id"] for r in db().execute(
        "SELECT id FROM items WHERE group_id=? AND id!=? ORDER BY position,id", (group_id, item_id))]
    if before_id in ids:
        ids.insert(ids.index(before_id), item_id)
    else:
        ids.append(item_id)
    for pos, iid in enumerate(ids):
        db().execute("UPDATE items SET position=?, group_id=? WHERE id=?", (pos, group_id, iid))


# ------------------------------------------------------------------ serialisers
def board_payload(board_id):
    d = db()
    board = d.execute("SELECT * FROM boards WHERE id=?", (board_id,)).fetchone()
    if not board:
        return None
    return {
        "board": dict(board),
        "groups": [dict(r) for r in d.execute(
            "SELECT * FROM groups WHERE board_id=? ORDER BY position,id", (board_id,))],
        "columns": [{**dict(r), "settings": json.loads(r["settings"] or "{}")} for r in d.execute(
            "SELECT * FROM columns WHERE board_id=? ORDER BY position,id", (board_id,))],
        "items": [{
            "id": r["id"], "group_id": r["group_id"], "name": r["name"], "position": r["position"],
            "archived": bool(r["archived"]), "values": json.loads(r["vals"] or "{}"),
            "created_at": r["created_at"],
        } for r in d.execute(
            "SELECT * FROM items WHERE board_id=? ORDER BY position,id", (board_id,))],
        "automations": [dict(r) for r in d.execute(
            "SELECT * FROM automations WHERE board_id=? ORDER BY id", (board_id,))],
    }


# ------------------------------------------------------------------ automations
def run_automations(item_id, changed):
    """changed = {column_id(str): new_value}. Apply matching automations."""
    d = db()
    for col_id, new_val in changed.items():
        for a in d.execute("SELECT * FROM automations WHERE column_id=?", (int(col_id),)).fetchall():
            if a["value"] != new_val:
                continue
            if a["action"] == "archive":
                d.execute("UPDATE items SET archived=1 WHERE id=?", (item_id,))
            elif a["action"] == "move" and a["target_group_id"]:
                place_item(item_id, a["target_group_id"], None)


# ------------------------------------------------------------------ routes: pages
@app.get("/")
def index():
    return send_from_directory(HERE, "index.html")


@app.get("/static/<name>")
def assets(name):
    if name not in ASSETS:
        return jsonify(error="not found"), 404
    return send_from_directory(HERE, name)


# ------------------------------------------------------------------ routes: boards
@app.get("/api/boards")
def list_boards():
    return jsonify([dict(r) for r in db().execute("SELECT * FROM boards ORDER BY position,id")])


@app.post("/api/boards")
def create_board():
    name = (request.json or {}).get("name", "").strip() or "New board"
    cur = db().execute("INSERT INTO boards(name,position) VALUES(?,?)", (name, next_pos("boards", "1=1", ())))
    bid = cur.lastrowid
    make_column(bid, "Owner", "person")
    make_column(bid, "Status", "status")
    make_column(bid, "Due date", "date")
    g1 = make_group(bid, "To do", "#579bfc")
    make_group(bid, "Done", "#00c875")
    make_item(bid, g1, "My first task")
    db().commit()
    return jsonify(board_payload(bid)), 201


@app.get("/api/boards/<int:bid>")
def get_board(bid):
    p = board_payload(bid)
    return (jsonify(p), 200) if p else (jsonify(error="not found"), 404)


@app.patch("/api/boards/<int:bid>")
def rename_board(bid):
    db().execute("UPDATE boards SET name=? WHERE id=?", ((request.json or {}).get("name", "").strip() or "Untitled", bid))
    db().commit()
    return jsonify(ok=True)


@app.delete("/api/boards/<int:bid>")
def delete_board(bid):
    db().execute("DELETE FROM boards WHERE id=?", (bid,))
    db().commit()
    return jsonify(ok=True)


# ------------------------------------------------------------------ routes: groups
@app.post("/api/boards/<int:bid>/groups")
def create_group(bid):
    data = request.json or {}
    gid = make_group(bid, data.get("name", "").strip() or "New group", data.get("color", "#a25ddc"))
    db().commit()
    return jsonify(id=gid), 201


@app.patch("/api/groups/<int:gid>")
def update_group(gid):
    data = request.json or {}
    for field in ("name", "color"):
        if field in data:
            db().execute(f"UPDATE groups SET {field}=? WHERE id=?", (data[field], gid))
    db().commit()
    return jsonify(ok=True)


@app.delete("/api/groups/<int:gid>")
def delete_group(gid):
    db().execute("DELETE FROM groups WHERE id=?", (gid,))
    db().commit()
    return jsonify(ok=True)


# ------------------------------------------------------------------ routes: columns
@app.post("/api/boards/<int:bid>/columns")
def create_column(bid):
    data = request.json or {}
    ctype = data.get("type", "text")
    if ctype not in COLUMN_TYPES:
        return jsonify(error="bad column type"), 400
    cid = make_column(bid, data.get("name", "").strip() or ctype.title(), ctype)
    db().commit()
    return jsonify(id=cid), 201


@app.patch("/api/columns/<int:cid>")
def update_column(cid):
    data = request.json or {}
    if "name" in data:
        db().execute("UPDATE columns SET name=? WHERE id=?", (data["name"], cid))
    if "settings" in data:
        db().execute("UPDATE columns SET settings=? WHERE id=?", (json.dumps(data["settings"]), cid))
    db().commit()
    return jsonify(ok=True)


@app.delete("/api/columns/<int:cid>")
def delete_column(cid):
    db().execute("DELETE FROM columns WHERE id=?", (cid,))
    db().commit()
    return jsonify(ok=True)


# ------------------------------------------------------------------ routes: items
@app.post("/api/boards/<int:bid>/items")
def create_item(bid):
    data = request.json or {}
    iid = make_item(bid, data["group_id"], data.get("name", "").strip() or "New item", data.get("values"))
    db().commit()
    return jsonify(id=iid), 201


@app.patch("/api/items/<int:iid>")
def update_item(iid):
    data = request.json or {}
    row = db().execute("SELECT * FROM items WHERE id=?", (iid,)).fetchone()
    if not row:
        return jsonify(error="not found"), 404
    if "name" in data:
        db().execute("UPDATE items SET name=? WHERE id=?", (data["name"], iid))
    if "archived" in data:
        db().execute("UPDATE items SET archived=? WHERE id=?", (1 if data["archived"] else 0, iid))
    changed = {}
    if "values" in data:
        vals = json.loads(row["vals"] or "{}")
        for col_id, v in data["values"].items():
            if vals.get(str(col_id)) != v:
                changed[str(col_id)] = v
            vals[str(col_id)] = v
        db().execute("UPDATE items SET vals=? WHERE id=?", (json.dumps(vals), iid))
    if "group_id" in data:
        place_item(iid, data["group_id"], data.get("before_id"))
    if changed:
        run_automations(iid, changed)
    db().commit()
    return jsonify(ok=True)


@app.delete("/api/items/<int:iid>")
def delete_item(iid):
    db().execute("DELETE FROM items WHERE id=?", (iid,))
    db().commit()
    return jsonify(ok=True)


# ------------------------------------------------------------------ routes: automations
@app.post("/api/boards/<int:bid>/automations")
def create_automation(bid):
    d = request.json or {}
    if d.get("action") not in ("move", "archive"):
        return jsonify(error="bad action"), 400
    cur = db().execute(
        "INSERT INTO automations(board_id,column_id,value,action,target_group_id) VALUES(?,?,?,?,?)",
        (bid, d["column_id"], d["value"], d["action"], d.get("target_group_id")))
    db().commit()
    return jsonify(id=cur.lastrowid), 201


@app.delete("/api/automations/<int:aid>")
def delete_automation(aid):
    db().execute("DELETE FROM automations WHERE id=?", (aid,))
    db().commit()
    return jsonify(ok=True)


init_db()

if __name__ == "__main__":
    app.run(host=os.environ.get("BOARDLY_HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 5000)), debug=False)
