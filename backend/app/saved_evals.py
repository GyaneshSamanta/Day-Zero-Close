"""Only the API reads the local, versioned evaluation artifacts."""
import hashlib
import json
from datetime import datetime
from pathlib import Path

from fastapi import HTTPException


def saved_report(file: Path, rows_key: str) -> dict:
    try:
        raw = file.read_bytes()
    except FileNotFoundError:
        raise HTTPException(404, "No saved evaluation file.") from None
    except OSError:
        raise HTTPException(503, "Saved evaluation file cannot be read.") from None
    try:
        data = json.loads(raw, parse_constant=lambda _: None)
        timestamp = datetime.fromisoformat(data["generated_at"].replace("Z", "+00:00"))
        rows = data[rows_key]
        if timestamp.tzinfo is None or not isinstance(rows, list) or not rows:
            raise ValueError()
        if not all(isinstance(row, dict) and row for row in rows):
            raise ValueError()
        if rows_key == "journey_assertions":
            if not isinstance(data["deterministic_checks_coverage"], dict):
                raise ValueError()
            if len({row["case_id"] for row in rows}) != len(rows):
                raise ValueError()
            if not all(isinstance(row["passed"], bool) for row in rows):
                raise ValueError()
            for model in data.get("bedrock_live_benchmark", []):
                if not isinstance(model["ok"], str) or not isinstance(model["display"], str):
                    raise ValueError()
                if not all(isinstance(model[k], (float, int)) for k in ("mean_latency_s", "cost_per_inv_inr")):
                    raise ValueError()
        elif not all(isinstance(row["display"], str) for row in rows):
            raise ValueError()
    except (KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(422, "Saved evaluation has an invalid format.") from None
    return {
        "available": True, "source": "saved_file", "path": "evals/" + file.name,
        "updated_at": data["generated_at"], "sha256": hashlib.sha256(raw).hexdigest(), "report": data,
    }
