# Local Wispr Flow Runtime Setup (Zero External Egress)

DocDrop / SwasthyaFlow routes **all** speech capture (QR patient intake, Exotel automated phone calls, and doctor dictation) through a single internal interface: `src/lib/transcription.ts` → `src/lib/engines/wisprLocal.ts`.

## 1. Obtain a Clinic-Deployable Licence
1. Contact **`enterprise@wisprflow.ai`** requesting:
   - A self-hosted / clinic-deployable Wispr Flow runtime container image
   - Approved clinical use & redistribution terms
   - Supported languages (`en-IN`, `hi-IN`, Hinglish code-switching, `kn-IN`, and India's 22 Eighth Schedule languages)
   - Local REST/WebSocket audio interface (`/v1/transcribe`)

## 2. Configure the Compose Sidecar
Place the licensed runtime container on the internal Docker network (`wispr-sidecar`) with **no public internet egress**:

```env
WISPR_RUNTIME_URL=http://wispr-sidecar:8080
WISPR_LICENSE_PATH=/run/secrets/wispr.lic
```

*(Optional local-only interim ASR: set `SPEECH_INTERIM_ENGINE=<local-indic-asr>` — Reception will label the chip **Interim**.)*

## 3. Verify Locally
```bash
node scripts/verify-speech.mjs
```
When not connected, Reception displays **Speech engine: Not connected**, mic buttons are disabled with a clear message, and typed input works everywhere without silent cloud fallback.
