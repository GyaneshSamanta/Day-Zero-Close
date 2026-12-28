"""Single-writer SQLite review ledger. No approvals, payments, or raw document blobs."""
from __future__ import annotations

import base64
from contextlib import closing, contextmanager
import hashlib
import os
from pathlib import Path
import sqlite3

from fastapi import HTTPException

from . import documents
from .datasets import document_feed

DEMO_DB = Path(__file__).resolve().parents[1] / "data" / "document-review.db"

SCHEMA = """
CREATE TABLE ledger_meta(mode TEXT NOT NULL);
CREATE TABLE orders(entity TEXT, po TEXT, conflict TEXT DEFAULT '', feed_error TEXT DEFAULT '',
                    synced TEXT, PRIMARY KEY(entity,po));
CREATE TABLE docs(id INTEGER PRIMARY KEY, entity TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL,
                  po TEXT NOT NULL, body TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', reserved INTEGER DEFAULT 0,
                  UNIQUE(entity,role,name), FOREIGN KEY(entity,po) REFERENCES orders);
CREATE INDEX po_docs ON docs(entity,po,id);
CREATE TABLE lines(doc INTEGER REFERENCES docs, line TEXT, po_line TEXT, sku TEXT, qty INTEGER,
                   amount_minor INTEGER, PRIMARY KEY(doc,line));
CREATE INDEX line_ref ON lines(doc,po_line);
CREATE TABLE allocations(invoice INTEGER, line TEXT, grn INTEGER, receipt_line TEXT,
                         po_line TEXT, quantity INTEGER CHECK(quantity>0),
                         PRIMARY KEY(invoice,line,grn,receipt_line),
                         FOREIGN KEY(invoice,line) REFERENCES lines,
                         FOREIGN KEY(grn,receipt_line) REFERENCES lines);
CREATE INDEX receipt_usage ON allocations(grn,receipt_line);
CREATE TABLE sources(id INTEGER PRIMARY KEY, entity TEXT, role TEXT, po TEXT, bucket TEXT,
                     object_key TEXT, version TEXT, sha256 TEXT, doc INTEGER REFERENCES docs,
                     issue TEXT, seen TEXT DEFAULT CURRENT_TIMESTAMP,
                     UNIQUE(entity,role,bucket,object_key,version));
CREATE INDEX source_order ON sources(entity,po,bucket,object_key);
CREATE INDEX source_doc ON sources(doc,id);
"""


def migrate(db, mode):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version == 0:
        if db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone():
            raise HTTPException(503, "Use a dedicated empty document database.")
        for statement in SCHEMA.split(";"):
            if statement.strip():
                db.execute(statement)
        db.execute("INSERT INTO ledger_meta VALUES(?)", (mode,))
        db.execute("PRAGMA user_version=1")
    if version not in (0, 1, 2) or db.execute("SELECT mode FROM ledger_meta").fetchone()[0] != mode:
        raise HTTPException(503, "Document database version or environment mismatch.")

    if version < 2:
        db.execute("""CREATE TABLE review_cases(entity TEXT, invoice TEXT, original TEXT NOT NULL,
                      PRIMARY KEY(entity, invoice))""")
        db.execute("""CREATE TABLE review_events(entity TEXT, invoice TEXT, revision INTEGER, event TEXT NOT NULL,
                      PRIMARY KEY(entity,invoice,revision), FOREIGN KEY(entity,invoice) REFERENCES review_cases)""")
        db.execute("PRAGMA user_version=2")


def _freeze(db, entity, po, why):
    db.execute("UPDATE orders SET conflict=? WHERE entity=? AND po=?", (why, entity, po))


def _record(db, entity, role, fmt, raw, bucket="", key="", version="", expected_po=None):
    digest = hashlib.sha256(raw).hexdigest()
    if not bucket:
        key, version = fmt, digest
    previous = db.execute("""SELECT po,issue,id FROM sources WHERE entity=? AND role=? AND bucket=?
                             AND object_key=? AND version=?""", (entity, role, bucket, key, version)).fetchone()
    if previous:
        return previous["po"], True, previous["issue"], previous["id"], set()
    doc, issue = documents.parse(raw, fmt, role, entity, expected_po)
    po = doc.po_number if doc else expected_po
    affected = set()
    if po:
        db.execute("INSERT OR IGNORE INTO orders(entity,po) VALUES(?,?)", (entity, po))
        affected.add(po)
    doc_id = None
    duplicate = False
    if doc:
        old = db.execute("SELECT id,po,body FROM docs WHERE entity=? AND role=? AND name=?",
                         (entity, role, doc.document_id)).fetchone()
        body = doc.model_dump_json()
        if old and old["body"] != body:
            issue = "Conflicting revision of the same document ID. Review both sources."
            affected.add(old["po"])
            for number in affected:
                _freeze(db, entity, number, issue)
        elif old:
            duplicate, doc_id = True, old["id"]
            affected.clear()
        else:
            doc_id = db.execute("INSERT INTO docs(entity,role,name,po,body) VALUES(?,?,?,?,?)",
                                (entity, role, doc.document_id, po, body)).lastrowid
            db.executemany("INSERT INTO lines VALUES(?,?,?,?,?,?)",
                           [(doc_id, x.line_id, x.po_line_id or x.line_id, x.sku, x.quantity, x.amount_minor)
                            for x in doc.lines])
    if bucket:
        replaced = db.execute("""SELECT 1 FROM sources WHERE entity=? AND bucket=? AND object_key=?
                                 AND doc IS NOT ? LIMIT 1""", (entity, bucket, key, doc_id)).fetchone()
        if issue or replaced:
            issue = issue or "S3 key changed document identity. Review source revisions."
            _freeze(db, entity, po, issue)
            affected.add(po)
    source = db.execute("""INSERT INTO sources(entity,role,po,bucket,object_key,version,sha256,doc,issue)
                           VALUES(?,?,?,?,?,?,?,?,?)""",
                        (entity, role, po, bucket, key, version, digest, doc_id, issue)).lastrowid
    return po, duplicate, issue, source, affected


def _refresh(db, entity, po):
    scope = (entity, po)
    known = {tuple(row) for row in db.execute(
        "SELECT bucket,object_key,version FROM sources WHERE entity=? AND po=? AND bucket<>''", scope)}
    previous_error = db.execute("SELECT feed_error FROM orders WHERE entity=? AND po=?", scope).fetchone()[0]
    affected = {po} if previous_error else set()
    try:
        # Fetch the entire bounded snapshot before changing the database.
        batch = document_feed.fetch(entity, po, known)
    except document_feed.FeedError as error:
        db.execute("UPDATE orders SET feed_error=? WHERE entity=? AND po=?", (str(error), *scope))
        return {po}
    for args in batch:
        affected.update(_record(db, entity, *args, expected_po=po)[4])
    db.execute("UPDATE orders SET feed_error='',synced=CURRENT_TIMESTAMP WHERE entity=? AND po=?", scope)
    return affected


def _reconcile(db, entity, po):
    scope = (entity, po)
    conflict, error = db.execute("SELECT conflict,feed_error FROM orders WHERE entity=? AND po=?", scope).fetchone()
    records = [(row["id"], documents.Document.model_validate_json(row["body"])) for row in db.execute(
        "SELECT id,body FROM docs WHERE entity=? AND po=? ORDER BY reserved DESC,id", scope)]
    reasons, allocations = documents.allocate(records, conflict or error)
    db.execute("DELETE FROM allocations WHERE invoice IN (SELECT id FROM docs WHERE entity=? AND po=?)", scope)
    db.executemany("INSERT INTO allocations VALUES(?,?,?,?,?,?)", allocations)
    for key, reason in reasons.items():
        db.execute("""UPDATE docs SET reason=?,reserved=CASE WHEN role='invoice' AND ?='' THEN 1 ELSE reserved END
                      WHERE id=?""", (reason, reason, key))


def _summary(db, entity, po, source, duplicate, issue, hosted):
    rows = db.execute("""SELECT s.id,s.role,s.po,s.bucket,s.object_key,s.version,s.sha256,s.seen,s.issue,
                        d.id AS doc,d.name,d.reason,o.synced,o.feed_error,o.conflict
                        FROM sources s LEFT JOIN docs d ON d.id=s.doc
                        LEFT JOIN orders o ON o.entity=s.entity AND o.po=s.po
                        WHERE s.entity=? AND (? IS NULL OR s.po=?)
                        AND (s.doc IS NULL OR s.id=coalesce(
                            (SELECT id FROM sources WHERE id=? AND doc=s.doc),
                            (SELECT max(id) FROM sources WHERE doc=s.doc)))
                        ORDER BY s.id=? DESC,s.id DESC LIMIT 50""", (entity, po, po, source, source)).fetchall()
    results = []
    for row in rows:
        item = dict(row)
        key = item.pop("doc")
        item["reason"] = item["issue"] or item["conflict"] or item["feed_error"] or item["reason"]
        item["decision"] = "HOLD" if item["reason"] else ("REVIEW" if row["role"] == "invoice" else "INDEXED")
        item["allocations"] = [dict(r) for r in db.execute(
            """SELECT a.line,a.po_line,d.name AS grn,a.receipt_line,a.quantity,l.sku
               FROM allocations a JOIN docs d ON d.id=a.grn JOIN lines l ON l.doc=a.invoice AND l.line=a.line
               WHERE a.invoice=? ORDER BY a.line,a.grn,a.receipt_line""", (key,))]
        results.append(item)
    order = db.execute("SELECT * FROM orders WHERE entity=? AND po=?", (entity, po)).fetchone()
    return {"entity_id": entity, "po_number": po, "duplicate": duplicate, "records": results,
            "issue": issue or (order and (order["feed_error"] or order["conflict"])) or "",
            "storage": "hosted_sqlite" if hosted else "demo_sqlite", "approval_enabled": False}


def _process(db, req, hosted):
    entity, po, role = req.entity_id, req.po_number, req.action
    source, duplicate, issue, affected = None, False, "", set()
    if role in ("list", "sync"):
        if req.format or req.data or (role == "sync" and (not hosted or not po)):
            raise HTTPException(422, "Refresh requires a hosted PO number and no file.")
        if role == "sync":
            db.execute("INSERT OR IGNORE INTO orders(entity,po) VALUES(?,?)", (entity, po))
    else:
        try:
            raw = base64.b64decode(req.data, validate=True)
        except ValueError:
            raise HTTPException(422, "Invalid file encoding.") from None
        if po or not 0 < len(raw) <= documents.MAX_BYTES:
            raise HTTPException(422, "Upload one non-empty file up to 256 KiB without overriding its PO.")
        po, duplicate, issue, source, affected = _record(db, entity, role, req.format.lower(), raw)
    if hosted and po and role in ("invoice", "sync") and not issue:
        affected.update(_refresh(db, entity, po))
    for number in affected:
        _reconcile(db, entity, number)
    return _summary(db, entity, po, source, duplicate, issue, hosted)


def run(req: documents.Request, *, hosted: bool):
    if hosted and req.action in ("po", "grn"):
        raise HTTPException(403, "Hosted supporting evidence must come from S3.")
    with transaction(hosted) as db:
        return _process(db, req, hosted)


@contextmanager
def transaction(hosted, *, pinned=False):
    path = Path(os.getenv("DZC_DOCUMENT_DB", "")) if hosted else DEMO_DB
    if pinned:
        if hosted:
            raise HTTPException(403, "Pinned demo storage is local only.")
        path = DEMO_DB.with_name("pinned-s3-review.db")
    if not path.is_absolute() or (hosted and path.resolve() == DEMO_DB.resolve()):
        raise HTTPException(503, "Dedicated persistent document database required.")
    try:
        with closing(sqlite3.connect(str(path), timeout=10)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE")
            migrate(db, "pinned_demo" if pinned else "hosted" if hosted else "demo")
            yield db
    except sqlite3.Error:
        raise HTTPException(503, "Document database unavailable. No changes committed.") from None
