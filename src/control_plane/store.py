from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any


class RunStore:
    """Thread-safe SQLite store for PatchPilot runs, streamed events, and benchmark results."""

    def __init__(self, db_path: Path | str | None = None) -> None:
        if db_path is None:
            default_dir = Path.home() / ".control_plane"
            default_dir.mkdir(parents=True, exist_ok=True)
            self.db_path = str(default_dir / "runs.db")
        else:
            self.db_path = str(db_path)
            if self.db_path != ":memory:":
                Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)

        self._lock = threading.Lock()
        self.conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            self.conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS runs (
                    run_id TEXT PRIMARY KEY,
                    case_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    status TEXT NOT NULL,
                    resolved INTEGER,
                    attempts INTEGER DEFAULT 0,
                    rollbacks INTEGER DEFAULT 0,
                    risk_score INTEGER DEFAULT 0,
                    risk_level TEXT DEFAULT 'low',
                    total_latency_ms INTEGER DEFAULT 0,
                    total_prompt_tokens INTEGER DEFAULT 0,
                    total_completion_tokens INTEGER DEFAULT 0,
                    created_at REAL NOT NULL,
                    report_json TEXT
                );
                CREATE TABLE IF NOT EXISTS run_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    run_id TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    stage TEXT NOT NULL,
                    status TEXT NOT NULL,
                    latency_ms INTEGER DEFAULT 0,
                    prompt_tokens INTEGER DEFAULT 0,
                    completion_tokens INTEGER DEFAULT 0,
                    model TEXT DEFAULT 'local',
                    detail TEXT DEFAULT '',
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS benchmarks (
                    bench_id TEXT PRIMARY KEY,
                    pass_at_1 REAL NOT NULL,
                    total_cases INTEGER NOT NULL,
                    resolved_cases INTEGER NOT NULL,
                    created_at REAL NOT NULL,
                    report_json TEXT NOT NULL
                );
                """
            )
            self.conn.commit()

    def create_run(self, run_id: str, case_id: str, title: str, mode: str) -> None:
        with self._lock:
            self.conn.execute(
                """
                INSERT INTO runs (run_id, case_id, title, mode, status, created_at)
                VALUES (?, ?, ?, ?, 'running', ?)
                """,
                (run_id, case_id, title, mode, time.time()),
            )
            self.conn.commit()

    def append_event(self, run_id: str, event: dict[str, Any]) -> None:
        with self._lock:
            self.conn.execute(
                """
                INSERT INTO run_events
                    (run_id, seq, stage, status, latency_ms, prompt_tokens, completion_tokens, model, detail, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    int(event.get("seq", 0)),
                    str(event.get("stage", "")),
                    str(event.get("status", "ok")),
                    int(event.get("latency_ms", 0)),
                    int(event.get("prompt_tokens", 0)),
                    int(event.get("completion_tokens", 0)),
                    str(event.get("model", "local")),
                    str(event.get("detail", "")),
                    time.time(),
                ),
            )
            self.conn.commit()

    def finish_run(self, run_id: str, report: dict[str, Any]) -> None:
        resolved = bool(report.get("resolved", False))
        diff = report.get("diff_risk") or {}
        with self._lock:
            self.conn.execute(
                """
                UPDATE runs
                SET status = ?,
                    resolved = ?,
                    attempts = ?,
                    rollbacks = ?,
                    risk_score = ?,
                    risk_level = ?,
                    total_latency_ms = ?,
                    total_prompt_tokens = ?,
                    total_completion_tokens = ?,
                    report_json = ?
                WHERE run_id = ?
                """,
                (
                    "resolved" if resolved else "failed",
                    1 if resolved else 0,
                    int(report.get("attempts", 0)),
                    int(report.get("rollbacks", 0)),
                    int(diff.get("risk_score", 0)),
                    str(diff.get("risk_level", "low")),
                    int(report.get("total_latency_ms", 0)),
                    int(report.get("total_prompt_tokens", 0)),
                    int(report.get("total_completion_tokens", 0)),
                    json.dumps(report),
                    run_id,
                ),
            )
            self.conn.commit()

    def mark_error(self, run_id: str, message: str) -> None:
        with self._lock:
            self.conn.execute(
                "UPDATE runs SET status = 'error', report_json = ? WHERE run_id = ?",
                (json.dumps({"failure_reason": message, "resolved": False}), run_id),
            )
            self.conn.commit()

    def list_runs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            rows = self.conn.execute(
                """
                SELECT run_id, case_id, title, mode, status, resolved, attempts, rollbacks,
                       risk_score, risk_level, total_latency_ms, total_prompt_tokens,
                       total_completion_tokens, created_at
                FROM runs
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    def get_run(self, run_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self.conn.execute("SELECT * FROM runs WHERE run_id = ?", (run_id,)).fetchone()
            if not row:
                return None
            events = self.conn.execute(
                """
                SELECT seq, stage, status, latency_ms, prompt_tokens, completion_tokens, model, detail, created_at
                FROM run_events
                WHERE run_id = ?
                ORDER BY seq ASC
                """,
                (run_id,),
            ).fetchall()
        data = dict(row)
        data["report"] = json.loads(data.pop("report_json")) if data.get("report_json") else None
        data["events"] = [dict(e) for e in events]
        return data

    def save_benchmark(self, bench_id: str, report: dict[str, Any]) -> None:
        with self._lock:
            self.conn.execute(
                """
                INSERT INTO benchmarks (bench_id, pass_at_1, total_cases, resolved_cases, created_at, report_json)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    bench_id,
                    float(report.get("pass_at_1", 0.0)),
                    int(report.get("total_cases", 0)),
                    int(report.get("resolved_cases", 0)),
                    time.time(),
                    json.dumps(report),
                ),
            )
            self.conn.commit()

    def list_benchmarks(self, limit: int = 20) -> list[dict[str, Any]]:
        with self._lock:
            rows = self.conn.execute(
                "SELECT * FROM benchmarks ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            d["report"] = json.loads(d.pop("report_json"))
            out.append(d)
        return out

    def delete_run(self, run_id: str) -> bool:
        with self._lock:
            cur = self.conn.execute("DELETE FROM runs WHERE run_id = ?", (run_id,))
            self.conn.execute("DELETE FROM run_events WHERE run_id = ?", (run_id,))
            self.conn.commit()
            return cur.rowcount > 0

    def close(self) -> None:
        with self._lock:
            self.conn.close()

