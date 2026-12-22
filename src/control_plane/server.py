from __future__ import annotations

import asyncio
import json
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from control_plane.store import RunStore
from agent_forge.trace.analyzer import analyze_trace
from agent_forge.trace.schemas import Span
from eval_studio.hallu.verifier import verify_answer
from eval_studio.promptlab.cli import _demo_suite as _promptlab_demo_suite
from eval_studio.promptlab.runner import DemoBackend as PromptDemoBackend
from eval_studio.promptlab.runner import PromptLabRunner, compare_variants
from eval_studio.rag.chunking import chunk_fixed, chunk_sentences
from eval_studio.rag.cli import _demo_corpus as _rag_demo_corpus
from eval_studio.rag.metrics import evaluate_retriever
from eval_studio.rag.retrieval import BM25Retriever, HybridRetriever, TFIDFRetriever
from patch_pilot.benchmarks import build_builtin_cases, run_builtin_benchmark
from patch_pilot.llm import OpenRouterClient, ScriptedLLMClient
from patch_pilot.orchestrator import PatchPilot
from patch_pilot.schemas import IssueSpec, RunEvent


class HalluCheckRequest(BaseModel):
    answer: str
    sources: dict[str, str]


class RagBenchRequest(BaseModel):
    k: int = 3


class StartDemoRunRequest(BaseModel):
    case_id: str = "discount-clamp"


class StartLiveRunRequest(BaseModel):
    repo_path: str
    title: str
    description: str
    error_trace: str = ""
    expected_behavior: str = ""
    target_hints: list[str] = []
    repro_model: str = "openrouter/free"
    patch_model: str = "openrouter/free"
    debug_model: str = "openrouter/free"
    max_retries: int = 3
    apply_patch: bool = False


def create_app(db_path: Path | str | None = None) -> FastAPI:
    app = FastAPI(title="control-plane", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    store = RunStore(db_path=db_path)
    app.state.store = store

    # Live per-run in-memory subscriber queues for instant SSE fanout
    live_lock = threading.Lock()
    subscribers: dict[str, list[asyncio.Queue[dict[str, Any]]]] = {}
    loops: dict[str, asyncio.AbstractEventLoop] = {}

    def _publish(run_id: str, payload: dict[str, Any]) -> None:
        with live_lock:
            qs = list(subscribers.get(run_id, []))
            loop = loops.get(run_id)
        if not qs or loop is None:
            return
        for q in qs:
            loop.call_soon_threadsafe(q.put_nowait, payload)

    def _run_demo_worker(run_id: str, case_id: str) -> None:
        cases = {c.case_id: c for c in build_builtin_cases()}
        case = cases.get(case_id) or next(iter(cases.values()))
        try:
            with tempfile.TemporaryDirectory(prefix="cp_demo_") as tmp:
                repo_dir = Path(tmp)
                for rel, content in case.files.items():
                    p = repo_dir / rel
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_text(content, encoding="utf-8")

                def on_event(ev: RunEvent) -> None:
                    ev_dict = ev.model_dump()
                    store.append_event(run_id, ev_dict)
                    _publish(run_id, {"type": "event", "data": ev_dict})

                client = ScriptedLLMClient(repro=case.repro, patches=case.patches, model_name="offline-demo")
                pilot = PatchPilot(client=client, max_retries=3, on_event=on_event)
                report = pilot.run(repo_dir, case.issue)
                rep_dict = report.model_dump()
                store.finish_run(run_id, rep_dict)
                _publish(run_id, {"type": "done", "data": rep_dict})
        except Exception as exc:  # pragma: no cover - defensive runtime guard
            store.mark_error(run_id, str(exc))
            _publish(run_id, {"type": "error", "data": {"message": str(exc)}})

    def _run_live_worker(run_id: str, req: StartLiveRunRequest) -> None:
        try:
            repo_dir = Path(req.repo_path)
            if not repo_dir.exists() or not repo_dir.is_dir():
                raise ValueError(f"Repository path does not exist: {req.repo_path}")

            def on_event(ev: RunEvent) -> None:
                ev_dict = ev.model_dump()
                store.append_event(run_id, ev_dict)
                _publish(run_id, {"type": "event", "data": ev_dict})

            issue = IssueSpec(
                issue_id=run_id,
                title=req.title,
                description=req.description,
                error_trace=req.error_trace,
                expected_behavior=req.expected_behavior,
                target_hints=req.target_hints,
            )
            client = OpenRouterClient(
                repro_model=req.repro_model,
                patch_model=req.patch_model,
                debug_model=req.debug_model,
            )
            try:
                pilot = PatchPilot(client=client, max_retries=req.max_retries, on_event=on_event)
                report = pilot.run(repo_dir, issue, apply_patch=req.apply_patch)
            finally:
                client.close()
            rep_dict = report.model_dump()
            store.finish_run(run_id, rep_dict)
            _publish(run_id, {"type": "done", "data": rep_dict})
        except Exception as exc:
            store.mark_error(run_id, str(exc))
            _publish(run_id, {"type": "error", "data": {"message": str(exc)}})

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "engine": "patch-pilot"}

    @app.get("/api/cases")
    def list_cases() -> list[dict[str, str]]:
        return [
            {
                "case_id": c.case_id,
                "title": c.issue.title,
                "description": c.issue.description,
                "expected_behavior": c.issue.expected_behavior,
            }
            for c in build_builtin_cases()
        ]

    @app.get("/api/runs")
    def list_runs() -> list[dict[str, Any]]:
        return store.list_runs()

    @app.get("/api/runs/{run_id}")
    def get_run(run_id: str) -> dict[str, Any]:
        run = store.get_run(run_id)
        if not run:
            raise HTTPException(status_code=404, detail="Run not found")
        return run

    @app.delete("/api/runs/{run_id}")
    def delete_run(run_id: str) -> dict[str, Any]:
        if not store.delete_run(run_id):
            raise HTTPException(status_code=404, detail="Run not found")
        return {"deleted": True, "run_id": run_id}

    @app.post("/api/runs/demo")
    async def start_demo_run(req: StartDemoRunRequest) -> dict[str, str]:
        cases = {c.case_id: c for c in build_builtin_cases()}
        if req.case_id not in cases:
            raise HTTPException(status_code=404, detail=f"Unknown case_id: {req.case_id}")
        case = cases[req.case_id]
        run_id = f"cp-{uuid.uuid4().hex[:8]}"
        store.create_run(run_id, case.case_id, case.issue.title, mode="demo")
        with live_lock:
            loops[run_id] = asyncio.get_running_loop()
            subscribers.setdefault(run_id, [])
        t = threading.Thread(target=_run_demo_worker, args=(run_id, case.case_id), daemon=True)
        t.start()
        return {"run_id": run_id, "status": "running", "stream_url": f"/api/runs/{run_id}/stream"}

    @app.post("/api/runs/live")
    async def start_live_run(req: StartLiveRunRequest) -> dict[str, str]:
        run_id = f"cp-{uuid.uuid4().hex[:8]}"
        store.create_run(run_id, "custom-repo", req.title, mode="openrouter")
        with live_lock:
            loops[run_id] = asyncio.get_running_loop()
            subscribers.setdefault(run_id, [])
        t = threading.Thread(target=_run_live_worker, args=(run_id, req), daemon=True)
        t.start()
        return {"run_id": run_id, "status": "running", "stream_url": f"/api/runs/{run_id}/stream"}

    @app.get("/api/runs/{run_id}/stream")
    async def stream_run(run_id: str) -> StreamingResponse:
        run = store.get_run(run_id)
        if not run:
            raise HTTPException(status_code=404, detail="Run not found")

        async def event_gen():
            # Replay already-persisted events first so page refreshes never lose state
            for ev in run["events"]:
                yield f"data: {json.dumps({'type': 'event', 'data': ev})}\n\n"
            if run["status"] != "running":
                yield f"data: {json.dumps({'type': 'done', 'data': run.get('report') or {}})}\n\n"
                return

            q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
            with live_lock:
                loops[run_id] = asyncio.get_running_loop()
                subscribers.setdefault(run_id, []).append(q)
            try:
                while True:
                    msg = await asyncio.wait_for(q.get(), timeout=30.0)
                    yield f"data: {json.dumps(msg)}\n\n"
                    if msg["type"] in ("done", "error"):
                        break
            except asyncio.TimeoutError:
                yield "data: {\"type\": \"keepalive\"}\n\n"
            finally:
                with live_lock:
                    if run_id in subscribers and q in subscribers[run_id]:
                        subscribers[run_id].remove(q)

        return StreamingResponse(
            event_gen(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.post("/api/bench")
    def run_bench() -> dict[str, Any]:
        report = run_builtin_benchmark().model_dump()
        bench_id = f"bn-{uuid.uuid4().hex[:8]}"
        store.save_benchmark(bench_id, report)
        return {"bench_id": bench_id, "report": report}

    @app.get("/api/bench")
    def list_benches() -> list[dict[str, Any]]:
        return store.list_benchmarks()

    @app.get("/api/trace/runs/{run_id}")
    def trace_run(run_id: str) -> dict[str, Any]:
        run = store.get_run(run_id)
        if not run:
            raise HTTPException(status_code=404, detail="Run not found")
        spans = [
            Span(
                step_index=ev["seq"],
                agent=ev["stage"],
                model=ev.get("model", "local"),
                status=ev.get("status", "ok"),
                latency_ms=int(ev.get("latency_ms", 0)),
                prompt_tokens=int(ev.get("prompt_tokens", 0)),
                completion_tokens=int(ev.get("completion_tokens", 0)),
                detail=ev.get("detail", ""),
            )
            for ev in run["events"]
        ]
        summary = analyze_trace(spans)
        return {
            "run_id": run_id,
            "summary": summary.model_dump(),
            "spans": [s.model_dump() for s in spans],
        }

    @app.post("/api/eval/prompt-ab")
    def run_prompt_ab() -> dict[str, Any]:
        baseline, candidate, cases = _promptlab_demo_suite()
        runner = PromptLabRunner(backend=PromptDemoBackend())
        base_summary = runner.run_variant(baseline, cases)
        cand_summary = runner.run_variant(candidate, cases)
        diff = compare_variants(base_summary, cand_summary)
        return {
            "baseline": base_summary.model_dump(),
            "candidate": cand_summary.model_dump(),
            "diff": diff.model_dump(),
        }

    @app.post("/api/eval/rag-bench")
    def run_rag_bench(req: RagBenchRequest = RagBenchRequest()) -> dict[str, Any]:
        docs, queries = _rag_demo_corpus()
        fixed_chunks = [c for d in docs for c in chunk_fixed(d, chunk_words=24, overlap_words=6)]
        sent_chunks = [c for d in docs for c in chunk_sentences(d, sentences_per_chunk=2)]
        strategies = [
            ("BM25 (fixed)", BM25Retriever(fixed_chunks)),
            ("TF-IDF (fixed)", TFIDFRetriever(fixed_chunks)),
            ("Hybrid RRF (fixed)", HybridRetriever(fixed_chunks)),
            ("Hybrid RRF (sentences)", HybridRetriever(sent_chunks)),
        ]
        metrics = [evaluate_retriever(name, ret, queries, k=req.k).model_dump() for name, ret in strategies]
        return {"k": req.k, "metrics": metrics}

    @app.post("/api/eval/hallu-check")
    def run_hallu_check(req: HalluCheckRequest) -> dict[str, Any]:
        report = verify_answer(req.answer, req.sources)
        return report.model_dump()

    # Serve built Vite frontend if present
    dist_dir = Path(__file__).resolve().parents[2] / "web" / "dist"
    if dist_dir.exists():
        assets_dir = dist_dir / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def serve_spa(full_path: str) -> FileResponse:
            candidate = dist_dir / full_path
            if full_path and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(dist_dir / "index.html"))

    return app

