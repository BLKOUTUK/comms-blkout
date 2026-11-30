#!/usr/bin/env python3
"""Weekly watch for MAGI-2 (Sand AI) on pay-per-use routes we can call (Rob, 30 Nov 2026).

As of 30 Nov 2026 MAGI-2 was only on Higgsfield's app plan and as self-host weights
(8 Hopper GPUs). This checks OpenRouter, fal and Hugging Face inference providers and
sends Rob a Telegram note when any of them lists it. Silent otherwise. A source that
errors prints FAILED and the run exits non-zero, so a broken check shows red, not "none".
"""
import json, os, re, sys, urllib.parse, urllib.request

NEEDLE = re.compile(r"(?<![a-z])magi(?![a-z])")  # whole word: not "grok-imagine"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "model-watch/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def openrouter():
    d = get("https://openrouter.ai/api/v1/videos/models")["data"]
    assert len(d) > 5, f"only {len(d)} video models listed"
    return [f"OpenRouter: {m['id']}" for m in d if NEEDLE.search((m["id"] + " " + m.get("name", "")).lower())]


def fal():
    d = get("https://fal.ai/api/models?keywords=magi")["items"]
    return [f"fal: {m['id']}" for m in d if NEEDLE.search((m["id"] + " " + m.get("title", "")).lower())]


def huggingface():
    d = get("https://huggingface.co/api/models/sand-ai/MAGI-2-preview?expand[]=inferenceProviderMapping")
    return [f"Hugging Face provider: {p}" for p in (d.get("inferenceProviderMapping") or {})]


def telegram(text):
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if not (token and chat):
        print("FAILED: no Telegram secrets; found but not sent")
        return False
    body = urllib.parse.urlencode({"chat_id": chat, "text": text}).encode()
    urllib.request.urlopen(f"https://api.telegram.org/bot{token}/sendMessage", body, timeout=30)
    return True


def main():
    found, failed = [], []
    for name, fn in [("openrouter", openrouter), ("fal", fal), ("huggingface", huggingface)]:
        try:
            hits = fn()
            print(f"{name}: {len(hits)} hit(s)")
            found += hits
        except Exception as e:  # noqa: BLE001
            print(f"FAILED {name}: {e}")
            failed.append(name)
    if found:
        msg = "MAGI-2 is now on a route we can use:\n" + "\n".join(found) + \
              "\n\nRun the blind MAGI-2 vs Seedance 2.5 Film Studio test? (memory: reference_higgsfield_cli)"
        print(msg)
        if "--dry-run" not in sys.argv and not telegram(msg):
            sys.exit(1)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
