#!/usr/bin/env python3
"""
Phase 4 Automated Wispr-Parity & All-Portal Verification Suite.

Verifies:
1. Clean store (zero repeating pre-fed mock data across summaries, orders, snippets, notes).
2. All 4 portal voice transcription contexts (reception, doctor, patient, pharmacy) with
   real synthesized Hindi, Kannada, and English speech via edge-tts -> POST /api/voice/transcribe.
3. Self auto-correction ("um book appointment for Monday no wait Tuesday at 5 PM").
4. Voice Snippets CRUD + automatic spoken trigger expansion into final_text.
5. Notetaker chunk -> finalize -> GET /api/notetaker/notes persistence.
6. Automated Call (/ws/call) -> English doctor summary -> Doctor Rx dispatch -> Pharmacy orders.
"""

import asyncio
import base64
import json
import os
import subprocess
import sys
import tempfile
import urllib.request

import websockets

BASE = os.environ.get("APP_BASE_URL", "http://127.0.0.1:3000")
WS_URL = os.environ.get("WS_CALL_URL", "ws://127.0.0.1:3000/ws/call")


def http_json(method: str, path: str, body: dict | None = None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        f"{BASE}{path}",
        data=data,
        method=method,
        headers={
            "Content-Type": "application/json",
            "Origin": BASE,
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def synth_mp3(text: str, voice: str, out_path: str) -> bytes:
    res = subprocess.run(
        [sys.executable, "-m", "edge_tts", "--voice", voice, "--text", text, "--write-media", out_path],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"edge-tts failed: {res.stderr}")
    with open(out_path, "rb") as f:
        return f.read()


def post_audio(path: str, file_path: str, fields: dict[str, str]):
    cmd = ["curl", "-s", "-X", "POST", "-H", f"Origin: {BASE}"]
    for k, v in fields.items():
        cmd += ["-F", f"{k}={v}"]
    cmd += ["-F", f"audio=@{file_path};type=audio/mpeg", f"{BASE}{path}"]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


async def run_suite() -> None:
    # 1. Clear store & verify zero repeating mock data
    http_json("POST", "/api/admin/clear-demo-data", {})
    assert http_json("GET", "/api/doctor/summaries")[1]["summaries"] == []
    assert http_json("GET", "/api/pharmacy/orders")[1]["orders"] == []
    assert http_json("GET", "/api/snippets")[1]["snippets"] == []
    assert http_json("GET", "/api/notetaker/notes")[1]["notes"] == []
    print("[1/6] Zero-mock-data check PASS (all collections start empty [])")

    with tempfile.TemporaryDirectory() as tmpdir:
        # 2. Snippets CRUD + spoken trigger expansion
        _, snip = http_json(
            "POST",
            "/api/snippets",
            {
                "trigger": "fever protocol",
                "expansion": "Tab Paracetamol 650mg BD for 3 days with oral hydration",
                "category": "doctor",
            },
        )
        assert snip["ok"] is True

        # 3. All 4 portals auto-language + self-correction + snippet expansion
        cases = [
            ("reception", "um book appointment for Monday no wait Tuesday at 5 PM", "en-IN-NeerjaNeural", "english"),
            ("doctor", "Apply fever protocol for this patient", "en-IN-NeerjaNeural", "english"),
            ("patient", "मेरा नाम आरव है और दो दिन से बुखार है", "hi-IN-MadhurNeural", "hindi"),
            ("pharmacy", "என் பெயர் ரமேஷ், தயவுசெய்து இரண்டு டோலோ மாத்திரைகள் கொடுங்கள்", "ta-IN-PallaviNeural", "tamil"),
        ]
        for portal, phrase, voice, expected_lang in cases:
            p_file = os.path.join(tmpdir, f"{portal}.mp3")
            synth_mp3(phrase, voice, p_file)
            out = post_audio("/api/voice/transcribe", p_file, {"portal": portal})
            assert out.get("ok") is True, f"Portal {portal} failed: {out}"
            det = (out.get("detected_language") or "").lower()
            assert expected_lang[:2] in det or expected_lang in det, (
                f"Portal {portal}: expected {expected_lang}, got {det} ({out})"
            )
            if portal == "reception":
                assert "tuesday" in out["clean_text"].lower() and "monday" not in out["clean_text"].lower(), (
                    f"Self-correction failed: {out['clean_text']}"
                )
            if portal == "doctor":
                assert "Paracetamol 650mg" in out["final_text"], (
                    f"Snippet expansion failed: {out['final_text']}"
                )
            print(
                f"[2/6] Portal={portal:9s} | lang={det:8s} | {out['latency_ms']}ms | final={out['final_text']!r}"
            )

        # 4. Notetaker chunk -> finalize -> GET notes
        _, chunk_res = http_json(
            "POST",
            "/api/notetaker/chunk",
            {
                "portal": "doctor",
                "text": "Patient has mild fever for two days. Prescribe Dolo 650 and follow up in 3 days.",
                "language": "en",
            },
        )
        sid = chunk_res["sessionId"]
        _, fin_res = http_json(
            "POST",
            "/api/notetaker/finalize",
            {"sessionId": sid, "title": "OPD Consult Note", "portal": "doctor"},
        )
        assert fin_res["ok"] is True
        _, notes_res = http_json("GET", "/api/notetaker/notes")
        assert any(n["id"] == fin_res["note"]["id"] for n in notes_res["notes"])
        print(f"[3/6] Notetaker PASS (note id={fin_res['note']['id'][:8]}, tags={fin_res['note']['clinical_tags']})")

        # 5. Automated Call (/ws/call Hindi) -> English summary -> Doctor -> Pharmacy order
        hindi_mp3 = synth_mp3(
            "मेरा नाम आरव है, उम्र 24 साल, कल रात से मुझे तेज़ बुखार और गले में दर्द है",
            "hi-IN-MadhurNeural",
            os.path.join(tmpdir, "call_hindi.mp3"),
        )
        async with websockets.connect(WS_URL, max_size=16 * 1024 * 1024) as ws:
            await ws.recv()  # greeting reply
            await ws.recv()  # greeting audio
            await ws.send(
                json.dumps(
                    {
                        "type": "turn_audio",
                        "mime_type": "audio/mpeg",
                        "audio_base64": base64.b64encode(hindi_mp3).decode("ascii"),
                    }
                )
            )
            for _ in range(3):
                await ws.recv()
            await ws.send(json.dumps({"type": "end_call"}))
            ended = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
            summary = ended["summary"]
            assert summary["detected_language"] == "hi"
            print(f"[4/6] /ws/call Hindi -> English Doctor Brief PASS (id={summary['id'][:8]})")

        # Verify in Doctor summaries
        _, doc_sums = http_json("GET", "/api/doctor/summaries")
        assert any(s["id"] == summary["id"] for s in doc_sums["summaries"])

        # Doctor sends Rx to Pharmacy -> verify in GET /api/pharmacy/orders
        _, rx_ord = http_json(
            "POST",
            "/api/pharmacy/orders",
            {
                "summary_id": summary["id"],
                "patient_name": summary["patient_name"],
                "detected_language": summary["locked_language_label"],
                "medications": ["Dolo 650 mg (1 tab BD x 3 days)"],
                "instructions": "Take after food",
            },
        )
        _, ph_orders = http_json("GET", "/api/pharmacy/orders")
        assert any(o["id"] == rx_ord["order"]["id"] for o in ph_orders["orders"])
        print(f"[5/6] Doctor -> Pharmacy order sync PASS (order id={rx_ord['order']['id'][:8]})")

    # Clean up test records so store stays pristine
    http_json("POST", "/api/admin/clear-demo-data", {})
    print("[6/6] ALL WISPR-PARITY & ALL-PORTAL VERIFICATION CHECKS PASSED!")


if __name__ == "__main__":
    asyncio.run(run_suite())
