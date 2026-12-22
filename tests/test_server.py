from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from control_plane.server import create_app


def test_health_cases_demo_run_and_history(tmp_path: Path) -> None:
    app = create_app(db_path=tmp_path / "runs.db")
    client = TestClient(app)

    assert client.get("/api/health").json()["status"] == "ok"
    cases = client.get("/api/cases").json()
    assert any(c["case_id"] == "discount-clamp" for c in cases)

    start = client.post("/api/runs/demo", json={"case_id": "discount-clamp"})
    assert start.status_code == 200
    run_id = start.json()["run_id"]

    # Wait briefly for background demo thread to finish
    deadline = time.time() + 15.0
    run_data = None
    while time.time() < deadline:
        res = client.get(f"/api/runs/{run_id}")
        assert res.status_code == 200
        run_data = res.json()
        if run_data["status"] != "running":
            break
        time.sleep(0.2)

    assert run_data is not None
    assert run_data["status"] == "resolved"
    assert run_data["report"]["resolved"] is True
    assert len(run_data["events"]) >= 6

    history = client.get("/api/runs").json()
    assert any(r["run_id"] == run_id for r in history)

    # Verify SSE replay works cleanly for completed run
    sse = client.get(f"/api/runs/{run_id}/stream")
    assert sse.status_code == 200
    assert "repro_verified_red" in sse.text
    assert '"type": "done"' in sse.text


def test_benchmark_endpoint_persists_report(tmp_path: Path) -> None:
    app = create_app(db_path=tmp_path / "bench.db")
    client = TestClient(app)

    resp = client.post("/api/bench")
    assert resp.status_code == 200
    data = resp.json()
    assert data["report"]["pass_at_1"] == 1.0
    assert data["report"]["resolved_cases"] == data["report"]["total_cases"]

    benches = client.get("/api/bench").json()
    assert len(benches) == 1
    assert benches[0]["bench_id"] == data["bench_id"]

