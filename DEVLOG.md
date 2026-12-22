# Devlog — control-plane

## 2026-12-22 — v0.1.0
- Built `control-plane` under `d:\projects\control-plane` as the full-stack web cockpit for `patch-pilot`.
- Implemented thread-safe SQLite `RunStore` persisting runs, streamed events, and benchmark reports.
- Built FastAPI server with REST endpoints (`/api/health`, `/api/cases`, `/api/runs`, `/api/runs/demo`, `/api/runs/live`, `/api/bench`) and replayable SSE streaming (`/api/runs/{id}/stream`).
- Built React + Vite + TypeScript dark-mode UI (`web/`) with Live Console, color-coded Unified Diff viewer, PR Summary preview, Run History, and Benchmarks tabs.
- Verified backend API tests and frontend production build.

## 2026-12-22 — v0.2.0 (Suite Integration, Live Browser QA & UX Polish)
- **Wired `agent-trace` & `eval-studio` (`9591337`):** Added `/api/trace/runs/{run_id}`, `/api/eval/prompt-ab`, `/api/eval/rag-bench`, and `/api/eval/hallu-check` endpoints in `server.py`, plus **Trace Flamegraph** and **Eval Studio** tabs in `web/src/App.tsx`.
- **Accessibility & Visual Polish (`6e15ef3`, `b29b810`):** Added `id`/`name` attributes across all form fields (clearing DevTools advisories), full-width HalluGuard textareas, `min-width: 56px` on short flamegraph bars, centered `1400px` layout, and single-line sidebar footer.
- **Run History UX (`b29b810`):** Added `DELETE /api/runs/{run_id}` in `store.py`/`server.py`, KPI summary strip (`Total Runs`, `Resolve Rate`, `Live / Demo`, `Avg Duration`), human-readable durations (`3m 35s`, `3.9s`, `—`) and relative timestamps, `OPENROUTER`/`DEMO` mode badges, status/mode filter pills, search box, and live `/api/health` status dot polling.
- **Verified:** `3 passed in 11.35s`, Vite build `569ms`, end-to-end Chrome DevTools QA across all 5 tabs with **0 console errors, 0 advisories, and 0 failed requests** (including live OpenRouter run `cp-751817ae`), secret-scanned and published **PUBLIC** (`https://github.com/NilesIsDaBest/control-plane`).

