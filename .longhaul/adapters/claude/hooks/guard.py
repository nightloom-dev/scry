#!/usr/bin/env python3
"""PreToolUse guard: workers must not write protected paths; nobody but a human edits SPEC.md.
Duplicated in scripts/verify (protected-paths) for harnesses without hooks."""
import json
import os
import sys
from pathlib import Path

ROOT = Path(os.environ.get("CLAUDE_PROJECT_DIR", Path(__file__).resolve().parents[4]))
sys.path.insert(0, str(ROOT / "scripts"))
from lhlib import HUMAN_ONLY, under, worker_may_not_write  # noqa: E402

data = json.load(sys.stdin)
if os.environ.get("LONGHAUL_HOOK_LOG"):
    with open(os.environ["LONGHAUL_HOOK_LOG"], "a") as f:
        f.write(json.dumps(data, ensure_ascii=False) + "\n")
inp = data.get("tool_input") or {}
target = inp.get("file_path") or inp.get("notebook_path")
if not target:
    sys.exit(0)
p = Path(target)
p = p if p.is_absolute() else Path(data.get("cwd") or ROOT) / p
repo = next((d for d in [p.parent, *p.parent.parents] if (d / ".git").exists()), ROOT)
try:
    rel = p.resolve().relative_to(repo.resolve()).as_posix()
except ValueError:
    sys.exit(0)
role = data.get("agent_type") or ""
if under(rel, HUMAN_ONLY):
    print(f"Longhaul: {rel} меняет только человек. Зафиксируй дыру в docs/spec/ASSUMPTIONS.md.", file=sys.stderr)
    sys.exit(2)
if role in ("worker", "reviewer") and worker_may_not_write(rel):
    print(f"Longhaul: {rel} — защищённый путь, воркеру только чтение. Нужна правка — задача decision для лида.",
          file=sys.stderr)
    sys.exit(2)
sys.exit(0)
