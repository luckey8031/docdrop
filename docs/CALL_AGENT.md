# Automated Voice Call-Conversation Agent (`src/lib/callAgent.ts`)

## State Machine
`DISCLOSURE` → `LANGUAGE` → `Q1..Q7` → `READBACK` → `CLOSE`  
Terminal safety/control states: `EMERGENCY_ESCALATED`, `HUMAN_HANDOFF`, `OPTED_OUT`.

## Rules & Guardrails
- **Disclosure First:** Identifies as the clinic's automated intake assistant (not a doctor). DTMF `1` continue, `2` human callback, `9` opt-out.
- **Zero Duplication:** Reuses `VERSIONED_INTAKE_QUESTIONS_V1` and `extractTurnDetails()` from `src/lib/intakeController.ts`.
- **Deterministic Safety:** Red-flag detection runs on every spoken turn in every language. On hit, immediately interrupts calmly, advises emergency/clinic care, sets `notifyStaff: true`, and never gives medical advice or reassurance.
- **Zero Egress Speech:** Listening calls `transcribe()` (`engines/wisprLocal.ts`, gated by `INTAKE_REQUIRE_WISPR=true`); speaking calls `synthesizeSpeech()` (`src/lib/tts.ts`, local `TTS_RUNTIME_URL` sidecar).
- **Offline Simulation:** Run `node scripts/simulate-call.mjs` to exercise Hinglish self-corrections, silence handling, red-flag interrupts, and opt-outs offline.
