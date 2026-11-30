import { getTranscriptionEngineStatus, transcribeAudioTurn } from "../src/lib/transcription.ts";

async function main() {
  const status = getTranscriptionEngineStatus();
  console.log("=== DocDrop Speech Engine Verification ===");
  console.log(JSON.stringify(status, null, 2));

  const synthetic = await transcribeAudioTurn({
    channel: "web_mic",
    syntheticFixtureText: "Kal se left ankle mein dard hai",
    syntheticFixtureLang: "hinglish",
  });
  console.log("\nSynthetic fixture check:", synthetic.ok ? "PASS" : "FAIL", "-", synthetic.text);

  if (!status.connected) {
    console.log(
      "\n[STATUS] Local Wispr runtime is NOT connected (external egress disabled). Follow docs/WISPR_RUNTIME_SETUP.md to enable live audio."
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
