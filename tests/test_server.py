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


def test_trace_and_eval_studio_endpoints(tmp_path: Path) -> None:
    app = create_app(db_path=tmp_path / "suite.db")
    client = TestClient(app)

    # Start a demo run and wait for completion to test trace flamegraph endpoint
    run_id = client.post("/api/runs/demo", json={"case_id": "slugify-collapse"}).json()["run_id"]
    deadline = time.time() + 15.0
    while time.time() < deadline:
        if client.get(f"/api/runs/{run_id}").json()["status"] != "running":
            break
        time.sleep(0.2)

    trace = client.get(f"/api/trace/runs/{run_id}")
    assert trace.status_code == 200
    assert trace.json()["summary"]["total_spans"] >= 6

    prompt_ab = client.post("/api/eval/prompt-ab")
    assert prompt_ab.status_code == 200
    assert prompt_ab.json()["candidate"]["pass_rate"] >= prompt_ab.json()["baseline"]["pass_rate"]

    rag = client.post("/api/eval/rag-bench", json={"k": 3})
    assert rag.status_code == 200
    assert len(rag.json()["metrics"]) == 4

    hallu = client.post(
        "/api/eval/hallu-check",
        json={
            "answer": "Starter plan costs $19. It also gives 500 free GPUs.",
            "sources": {"pricing.md": "Starter plan costs $19."},
        },
    )
    assert hallu.status_code == 200
    assert hallu.json()["unsupported_count"] == 1
    assert "500" in hallu.json()["verdicts"][1]["missing_numbers"]

    # Verify DELETE removes run and events cleanly
    del_resp = client.delete(f"/api/runs/{run_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert client.get(f"/api/runs/{run_id}").status_code == 404

