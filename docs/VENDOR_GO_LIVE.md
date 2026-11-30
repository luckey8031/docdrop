# Vendor Go-Live Checklist (India OPD Clinic)

Run `node scripts/verify-vendors.mjs` to inspect live readiness of every integration.

1. **Docker Hub Login (for image rebuilds)**
   - Run `docker login` in your terminal to refresh Docker Desktop credentials before running `docker compose up --build`.
2. **Licensed Local Wispr Runtime**
   - Contact `enterprise@wisprflow.ai` (see `docs/WISPR_RUNTIME_SETUP.md`).
   - Set `WISPR_RUNTIME_URL` and `WISPR_LICENSE_PATH`.
3. **Meta WhatsApp Business Platform**
   - Complete Meta Business Verification and register the clinic's WhatsApp Business phone number.
   - Submit the 5 templates in `docs/WHATSAPP_TEMPLATES.md`.
   - Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, and `WHATSAPP_VERIFY_TOKEN`.
   - Point webhook URL to `https://<your-domain>/api/webhooks/whatsapp`.
4. **Exotel Outbound Telephony & India DLT Registration**
   - Register Principal Entity & Caller ID under TRAI DLT rules for India.
   - Set `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_CALLER_ID`, and `EXOTEL_WEBHOOK_SECRET`.
   - Point call-status webhook to `https://<your-domain>/api/webhooks/exotel`.
5. **Public HTTPS/WSS Ingress**
   - Use Cloudflare Tunnel / ngrok for sandbox testing and a TLS reverse proxy (Caddy/Nginx) for production.
   - Set `PUBLIC_APP_URL=https://<your-domain>` and `ALLOWED_ORIGINS=https://<your-domain>`.
6. **Production Security Secrets**
   - Set a 256-bit random `SESSION_SECRET` (`openssl rand -hex 32`).
   - Replace seeded PostgreSQL password and staff PINs before live patient use.
