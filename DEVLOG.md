# Devlog — control-plane

## 2026-12-22 — v0.1.0
- Built `control-plane` under `d:\projects\control-plane` as the full-stack web cockpit for `patch-pilot`.
- Implemented thread-safe SQLite `RunStore` persisting runs, streamed events, and benchmark reports.
- Built FastAPI server with REST endpoints (`/api/health`, `/api/cases`, `/api/runs`, `/api/runs/demo`, `/api/runs/live`, `/api/bench`) and replayable SSE streaming (`/api/runs/{id}/stream`).
- Built React + Vite + TypeScript dark-mode UI (`web/`) with Live Console, color-coded Unified Diff viewer, PR Summary preview, Run History, and Benchmarks tabs.
- Verified backend API tests and frontend production build.

