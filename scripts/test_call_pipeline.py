#!/usr/bin/env python3
"""
End-to-End Automated Verification for SwasthyaFlow Clinical AI Voice Call (/ws/call).

1. Synthesizes a real Hindi patient voice audio clip using `edge-tts`:
   "मेरा नाम आरव है, उम्र 24 साल, कल रात से मुझे तेज़ बुखार और गले में दर्द है"
2. Connects via WebSocket to `ws://127.0.0.1:3000/ws/call`.
3. Verifies Turn 0 greeting text + audio (MP3 > 1000 bytes).
4. Sends the synthesized Hindi patient audio clip and verifies:
   - ffmpeg converts cleanly (no ffmpeg error)
   - STT transcribes Hindi & returns detected_language == "hi"
   - AI replies in Hindi asking the next doctor intake question
   - edge-tts returns non-empty MP3 audio bytes (len > 1000)
5. Sends `end_call` and verifies the English clinical summary is generated, stored,
   and retrievable from `GET http://127.0.0.1:3000/api/doctor/summaries`.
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

WS_URL = os.environ.get("WS_CALL_URL", "ws://127.0.0.1:3000/ws/call")
SUMMARIES_URL = os.environ.get(
    "SUMMARIES_URL", "http://127.0.0.1:3000/api/doctor/summaries"
)
HINDI_UTTERANCE = (
    "मेरा नाम आरव है, उम्र 24 साल, कल रात से मुझे तेज़ बुखार और गले में दर्द है"
)


def synthesize_hindi_patient_clip(out_mp3: str) -> bytes:
    cmd = [
        sys.executable,
        "-m",
        "edge_tts",
        "--voice",
        "hi-IN-MadhurNeural",
        "--text",
        HINDI_UTTERANCE,
        "--write-media",
        out_mp3,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"edge-tts failed: {res.stderr}")
    with open(out_mp3, "rb") as f:
        data = f.read()
    assert len(data) > 1000, f"Expected synthesized MP3 > 1000 bytes, got {len(data)}"
    return data


async def run_test() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        clip_path = os.path.join(tmpdir, "patient_hindi.mp3")
        patient_mp3 = synthesize_hindi_patient_clip(clip_path)
        print(f"[1/5] Synthesized Hindi patient clip: {len(patient_mp3)} bytes")

        async with websockets.connect(WS_URL, max_size=16 * 1024 * 1024) as ws:
            # Turn 0: expect ai_reply + ai_audio
            greeting_reply = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
            assert greeting_reply["type"] == "ai_reply", f"Unexpected: {greeting_reply}"
            greeting_audio = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
            assert greeting_audio["type"] == "ai_audio", f"Unexpected: {greeting_audio}"
            greeting_bytes = base64.b64decode(greeting_audio["audio_base64"])
            assert len(greeting_bytes) > 1000, "Greeting MP3 too small"
            print(
                f"[2/5] Turn 0 greeting received (voice={greeting_audio['voice']}, {len(greeting_bytes)} bytes MP3)"
            )

            # Turn 1: send real synthesized Hindi patient audio
            await ws.send(
                json.dumps(
                    {
                        "type": "turn_audio",
                        "mime_type": "audio/mpeg",
                        "audio_base64": base64.b64encode(patient_mp3).decode("ascii"),
                    }
                )
            )

            transcript_msg = None
            ai_reply_msg = None
            ai_audio_msg = None

            for _ in range(3):
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=30))
                if msg["type"] == "error":
                    raise AssertionError(f"Pipeline error at stage={msg.get('stage')}: {msg.get('message')}")
                if msg["type"] == "transcript":
                    transcript_msg = msg
                elif msg["type"] == "ai_reply":
                    ai_reply_msg = msg
                elif msg["type"] == "ai_audio":
                    ai_audio_msg = msg

            assert transcript_msg is not None, "Missing transcript message"
            assert ai_reply_msg is not None, "Missing ai_reply message"
            assert ai_audio_msg is not None, "Missing ai_audio message"

            assert transcript_msg["detected_language"] == "hi", (
                f"Expected detected_language='hi', got {transcript_msg}"
            )
            assert ai_reply_msg["locked_language"] == "hi", (
                f"Expected locked_language='hi', got {ai_reply_msg}"
            )
            assert ai_reply_msg["tts_voice"] == "hi-IN-SwaraNeural", (
                f"Expected hi-IN-SwaraNeural, got {ai_reply_msg['tts_voice']}"
            )
            # Confirm AI reply is in Hindi (Devanagari)
            assert any("\u0900" <= ch <= "\u097f" for ch in ai_reply_msg["text"]), (
                f"Expected Hindi reply, got: {ai_reply_msg['text']}"
            )

            reply_mp3 = base64.b64decode(ai_audio_msg["audio_base64"])
            assert len(reply_mp3) > 1000, f"Reply MP3 too small: {len(reply_mp3)}"

            print(
                f"[3/5] Turn 1 STT OK: detected_language={transcript_msg['detected_language']}, text={transcript_msg['text']!r}"
            )
            print(
                f"[4/5] Turn 1 AI Reply (Hindi) + TTS OK: voice={ai_audio_msg['voice']}, mp3={len(reply_mp3)} bytes"
            )

            # End call and verify English clinical handover summary
            await ws.send(json.dumps({"type": "end_call"}))
            ended_msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=15))
            assert ended_msg["type"] == "call_ended", f"Expected call_ended, got {ended_msg}"
            summary = ended_msg["summary"]
            summary_id = summary["call_summary_id"]
            assert summary["detected_language"] == "hi"
            assert "English Handover" in summary["doctor_brief"]
            assert "fever" in summary["doctor_brief"].lower()

        # Verify persisted summary via GET /api/doctor/summaries
        with urllib.request.urlopen(f"{SUMMARIES_URL}?id={summary_id}", timeout=10) as resp:
            assert resp.status == 200
            body = json.loads(resp.read().decode("utf-8"))
            assert body["ok"] is True
            assert body["summary"]["call_summary_id"] == summary_id
            print(f"[5/5] Summary persisted & retrieved via GET /api/doctor/summaries?id={summary_id}")
            print(f"      Doctor Brief: {body['summary']['doctor_brief']}")
            print("\nALL E2E VOICE CALL PIPELINE ASSERTIONS PASSED!")


if __name__ == "__main__":
    asyncio.run(run_test())
