from __future__ import annotations

import argparse

import uvicorn

from control_plane.server import create_app


def main() -> int:
    parser = argparse.ArgumentParser(prog="controlplane", description="Launch the ControlPlane web cockpit.")
    sub = parser.add_subparsers(dest="command")
    p_serve = sub.add_parser("serve", help="Start FastAPI server and web UI.")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()

    host = getattr(args, "host", "127.0.0.1")
    port = getattr(args, "port", 8080)
    app = create_app()
    print(f"ControlPlane running at http://{host}:{port}")
    uvicorn.run(app, host=host, port=port, log_level="info")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

