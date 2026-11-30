import { getTranscriptionEngineStatus } from "../src/lib/transcription.ts";
import { getWhatsAppStatus } from "../src/lib/channels/whatsapp.ts";
import { getExotelStatus } from "../src/lib/channels/exotelVoice.ts";

console.log("=== DocDrop Vendor Readiness Report ===");
console.log("1. Local Wispr Runtime:", getTranscriptionEngineStatus().label);
console.log(
  "2. Wispr Flow MCP (https://api.wisprflow.ai/connect/mcp):",
  process.env.WISPR_FLOW_MCP_TOKEN ? "Connected (token set)" : "Not connected (set WISPR_FLOW_MCP_TOKEN)"
);
console.log("3. Meta WhatsApp Cloud API:", getWhatsAppStatus().label);
console.log("4. Exotel Outbound Telephony:", getExotelStatus().label);
console.log(
  "5. Public HTTPS/WSS Ingress (PUBLIC_APP_URL):",
  process.env.PUBLIC_APP_URL ? "Configured" : "Not connected"
);
console.log("\nSee docs/VENDOR_GO_LIVE.md for exact onboarding steps.");
