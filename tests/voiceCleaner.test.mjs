import test from "node:test";
import assert from "node:assert/strict";
import { deterministicCleanVoiceText } from "../src/lib/voiceCleaner.ts";

test("VoiceCleaner: removes English fillers and fixes 'meet at 4 no wait 5 PM'", () => {
  const res = deterministicCleanVoiceText(
    "um, let's like, you know, meet at 4 no wait 5 PM"
  );
  assert.equal(res.clean_text, "Let's meet at 5 PM.");
});

test("VoiceCleaner: preserves clinical negations in Hinglish while fixing numeric corrections", () => {
  const neg = deterministicCleanVoiceText(
    "uh do din se bukhar hai lekin ulti nahi hai"
  );
  assert.match(neg.clean_text, /ulti nahi hai/i);

  const corr = deterministicCleanVoiceText("age 32 nahi 34");
  assert.match(corr.clean_text, /34/);
  assert.doesNotMatch(corr.clean_text, /32/);
});

test("VoiceCleaner: preserves Devanagari script and adds danda punctuation", () => {
  const hi = deterministicCleanVoiceText("दो दिन से बुखार और खांसी है");
  assert.equal(hi.clean_text, "दो दिन से बुखार और खांसी है।");
});
