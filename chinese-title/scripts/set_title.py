#!/usr/bin/env python3
"""UTF-8 safe helper to rename an Antigravity conversation via ConversationService."""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Rename an Antigravity conversation using UTF-8 JSON."
    )
    parser.add_argument("--id", dest="conversation_id", help="Target conversation ID")
    parser.add_argument("title", help="New concise Chinese title")
    args = parser.parse_args()

    title = args.title.strip()
    if not title:
        print("Error: title must not be empty.", file=sys.stderr)
        return 1

    addr = os.environ.get("ANTIGRAVITY_LS_ADDRESS", "").strip()
    csrf = os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "").strip()
    cid = (args.conversation_id or os.environ.get("ANTIGRAVITY_CONVERSATION_ID", "")).strip()

    if not addr or not csrf:
        print(
            "Error: ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN is missing.",
            file=sys.stderr,
        )
        return 1
    if not cid:
        print(
            "Error: conversation ID missing (pass --id or set ANTIGRAVITY_CONVERSATION_ID).",
            file=sys.stderr,
        )
        return 1

    url = f"http://{addr}/product.v1.ConversationService/UpdateConversation"
    body = json.dumps(
        {"conversationId": cid, "annotations": {"title": title}},
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrf,
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            resp_text = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        print(f"HTTP {exc.code}: {detail}", file=sys.stderr)
        return 1
    except urllib.error.URLError as exc:
        print(f"Request failed: {exc.reason}", file=sys.stderr)
        return 1

    data = json.loads(resp_text) if resp_text.strip() else {}
    actual_title = (data.get("annotations") or {}).get("title", title)
    print(f"Updated title for {cid}: {actual_title}")
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    raise SystemExit(main())
