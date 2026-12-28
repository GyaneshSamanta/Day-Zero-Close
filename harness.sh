#!/usr/bin/env bash
set -e

# Amazon Bedrock AgentCore Harness Launcher
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ -f "$SCRIPT_DIR/backend/.venv/bin/python" ]; then
    PYTHON_EXEC="$SCRIPT_DIR/backend/.venv/bin/python"
else
    PYTHON_EXEC="python3"
fi

exec "$PYTHON_EXEC" "$SCRIPT_DIR/run_harness.py" "$@"
