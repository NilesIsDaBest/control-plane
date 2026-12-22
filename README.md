# control-plane

Full-stack **FastAPI + React/TypeScript + SQLite + SSE** command center for **`patch-pilot`**.

## Features
- **Live Run Console** — Trigger offline demo bugs or live OpenRouter repo runs and watch every `RunEvent` stream in real time over Server-Sent Events (SSE).
- **Color-Coded Unified Diff & PR Preview** — Inspect minimal diffs, risk scores (0–100), and generated Markdown PR summaries.
- **Persistent Run History** — Every run and event is stored in SQLite (`~/.control_plane/runs.db`) so page refreshes never lose state.
- **One-Click Benchmarks** — Run `patch-pilot`'s seeded bug suite and track `Pass@1`, attempts, diff lines, and latency.

## Quick Start
```powershell
# 1. Install Python backend
pip install -e .

# 2. Build React/TypeScript frontend
cd web
npm.cmd install
npm.cmd run build
cd ..

# 3. Launch server (serves both API and built UI)
controlplane serve --port 8080
```
Then open `http://127.0.0.1:8080`.

