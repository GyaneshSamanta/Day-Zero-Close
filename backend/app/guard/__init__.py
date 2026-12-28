"""Fail-closed Pre-Commit Guard Engine package."""
from __future__ import annotations

from .guard_engine import GUARD_MODEL_ID, run_pre_commit_guard

__all__ = ["GUARD_MODEL_ID", "run_pre_commit_guard"]
