#!/usr/bin/env python3
"""Antigravity Stop hook: detect non-Chinese conversation titles and nudge rename."""

from __future__ import annotations

import json
from pathlib import Path
import re
import sys

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
TITLE_RE = re.compile(r'(?:^|\s)title\s*:\s*"((?:\\.|[^"\\])*)"')
APP_DIRS = ("antigravity", "antigravity-cli", "antigravity-ide")
MAX_NUDGES_PER_CONV = 2


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False))
    sys.stdout.flush()


def find_annotation_file(cid: str, artifact_dir: str) -> Path | None:
    if artifact_dir:
        candidate = Path(artifact_dir).parent.parent / "annotations" / f"{cid}.pbtxt"
        if candidate.is_file():
            return candidate
    home_gemini = Path.home() / ".gemini"
    for app_dir in APP_DIRS:
        candidate = home_gemini / app_dir / "annotations" / f"{cid}.pbtxt"
        if candidate.is_file():
            return candidate
    return None


def unescape_pbtxt_string(raw: str) -> str:
    out = bytearray()
    i = 0
    n = len(raw)
    escapes = {
        "n": ord("\n"),
        "r": ord("\r"),
        "t": ord("\t"),
        "\\": ord("\\"),
        '"': ord('"'),
        "'": ord("'"),
    }
    while i < n:
        ch = raw[i]
        if ch == "\\" and i + 1 < n:
            nxt = raw[i + 1]
            if nxt in escapes:
                out.append(escapes[nxt])
                i += 2
                continue
            if nxt in "01234567":
                end = i + 2
                while end < n and end < i + 4 and raw[end] in "01234567":
                    end += 1
                out.append(int(raw[i + 1 : end], 8) & 0xFF)
                i = end
                continue
        out.extend(ch.encode("utf-8"))
        i += 1
    return out.decode("utf-8", errors="replace")


def extract_top_level_title(text: str) -> str | None:
    """Keep only brace-depth-0 text (outside quoted strings) so nested fields cannot match."""
    top_chars: list[str] = []
    depth = 0
    in_quote = False
    escaped = False
    for ch in text:
        if in_quote:
            if depth == 0:
                top_chars.append(ch)
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_quote = False
        else:
            if ch == '"':
                in_quote = True
                if depth == 0:
                    top_chars.append(ch)
            elif ch == "{":
                depth += 1
                top_chars.append(" ")
            elif ch == "}":
                if depth > 0:
                    depth -= 1
                top_chars.append(" ")
            elif depth == 0:
                top_chars.append(ch)

    m = TITLE_RE.search("".join(top_chars))
    if not m:
        return None
    return unescape_pbtxt_string(m.group(1)).strip()


def state_file_path(cid: str, artifact_dir: str) -> Path:
    if artifact_dir:
        return Path(artifact_dir) / "scratch" / ".cn_title_state.json"
    return Path.home() / ".gemini" / "cache" / "chinese-title" / f"{cid}.json"


def load_state(path: Path) -> dict:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                count = int(data.get("count", 0))
                seen = [str(x) for x in data.get("seen", []) if isinstance(x, str)]
                return {"count": max(0, count), "seen": seen}
    except Exception:
        pass
    return {"count": 0, "seen": []}


def save_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")


def main() -> None:
    raw = sys.stdin.read()
    if not raw.strip():
        emit({})
        return
    payload = json.loads(raw)
    if not isinstance(payload, dict):
        emit({})
        return

    if payload.get("terminationReason") != "NO_TOOL_CALL":
        emit({})
        return
    if payload.get("continuationActive", False):
        emit({})
        return
    if payload.get("fullyIdle", True) is not True:
        emit({})
        return

    cid = payload.get("conversationId")
    if not isinstance(cid, str) or not cid.strip():
        emit({})
        return
    cid = cid.strip()

    artifact_dir = payload.get("artifactDirectoryPath")
    artifact_dir = artifact_dir.strip() if isinstance(artifact_dir, str) else ""

    pbtxt = find_annotation_file(cid, artifact_dir)
    if pbtxt is None:
        emit({})
        return

    text = pbtxt.read_text(encoding="utf-8", errors="replace")
    title = extract_top_level_title(text)

    if title:
        if CJK_RE.search(title):
            emit({})
            return
        state_key = title
        display_title = title
    else:
        last_user = payload.get("lastUserInput")
        last_user = last_user.strip() if isinstance(last_user, str) else ""
        if not last_user or CJK_RE.search(last_user):
            emit({})
            return
        state_key = "<EMPTY>"
        display_title = "（空）"

    sfile = state_file_path(cid, artifact_dir)
    state = load_state(sfile)
    if state["count"] >= MAX_NUDGES_PER_CONV or state_key in state["seen"]:
        emit({})
        return

    state["count"] += 1
    state["seen"].append(state_key)
    save_state(sfile, state)

    py_cmd = "python" if sys.platform == "win32" else "python3"
    set_title_script = Path(__file__).resolve().parent.parent / "scripts" / "set_title.py"
    reason = (
        f'[中文标题] 检测到当前对话标题仍为非中文（当前："{display_title}"）。'
        f'请立即运行 `{py_cmd} "{set_title_script}" "<6～16字简洁中文标题>"` 修正为中文标题，'
        "完成后简短结束回合即可。"
    )
    emit({"decision": "continue", "reason": reason})


if __name__ == "__main__":
    for stream in (sys.stdin, sys.stdout):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    try:
        main()
    except Exception:
        emit({})
