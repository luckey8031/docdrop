/**
 * Wispr-Style Self Auto-Correction Text Cleaner
 *
 * - Strips spoken fillers ("um", "uh", "err", "like", "you know", "matlab", etc.) & stutters ("I I want" -> "I want")
 * - Resolves mid-sentence self-corrections:
 *     "book for Monday no wait Tuesday at 5 PM" -> "Book for Tuesday at 5 PM."
 *     "500mg actually make it 650mg paracetamol" -> "650mg paracetamol."
 *     "age 32 nahi 34" -> "Age 34."
 * - Preserves clinical negations ("bukhar nahi hai", "ulti nahi hai") and original spoken language(s)
 * - Optional fast LLM polish (Groq llama-3.1-8b-instant / Ollama) with instant deterministic offline fallback.
 */

export interface CleanVoiceResult {
  clean_text: string;
  used_llm: boolean;
  edits_applied: string[];
}

const ENGLISH_FILLERS_RE =
  /(?:^|(?<=[\s,.;!?]))(?:u+m+|u+h+|e+r+m*|a+h+m*|hmm+|you\s+know|i\s+mean|sort\s+of|kind\s+of|basically)(?:\s*,)?(?=$|[\s,.;!?])/gi;

const HINDI_HINGLISH_FILLERS_RE =
  /(?:^|(?<=[\s,.;!?]))(?:woh\s+kya\s+bolte\s+hain|kya\s+bolte\s+hain|arre\s+yaar|matlab\s+ki|matlab(?=\s*,)|वो\s+क्या\s+बोलते\s+हैं)(?:\s*,)?(?=$|[\s,.;!?])/giu;

const STANDALONE_LIKE_FILLER_RE = /,\s*like\s*,|\blike\s*,|\b(?:um|uh)\s+like\b/gi;

export function deterministicCleanVoiceText(rawText: string): CleanVoiceResult {
  const edits: string[] = [];
  let text = rawText.replace(/\s+/g, " ").trim();
  if (!text) {
    return { clean_text: "", used_llm: false, edits_applied: [] };
  }

  // 1. Remove Whisper non-speech artifacts
  const beforeArtifacts = text;
  text = text
    .replace(/\[(?:blank_audio|silence|music|applause|laughter|inaudible|noise)\]/gi, "")
    .replace(/\((?:music|silence|applause|laughter|background\s+noise)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text !== beforeArtifacts) edits.push("removed_audio_artifacts");

  // 2. Remove spoken filler words
  const beforeFillers = text;
  text = text
    .replace(STANDALONE_LIKE_FILLER_RE, " ")
    .replace(ENGLISH_FILLERS_RE, "")
    .replace(HINDI_HINGLISH_FILLERS_RE, "")
    .replace(/\s*,\s*,+/g, ",")
    .replace(/^\s*,\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text !== beforeFillers) edits.push("removed_fillers");

  // 3. Resolve mid-sentence self-corrections:
  //    a) "500mg actually make it 650mg" / "Monday no wait Tuesday" / "4 no wait 5 PM"
  const beforeCorr = text;
  text = text.replace(
    /(\S+)\s*,?\s*\b(?:no\s+wait|wait\s+no|no\s+actually|actually\s+make\s+it|actually\s+no|make\s+it|sorry\s+no|sorry|i\s+mean)\b\s*,?\s*(\S+)/gi,
    "$2"
  );

  //    b) Hinglish/Hindi numeric or "ki jagah" corrections (never touches "bukhar nahi hai")
  text = text.replace(
    /(\S+)\s*,?\s*(?:\b(?:ki\s+jagah|nahi|nahin)\b|की\s+जगह|नहीं)\s*,?\s*(\S+)/giu,
    (match, prevWord: string, nextWord: string) => {
      const nextLower = nextWord.toLowerCase();
      if (
        /^(?:hai|hain|hua|hui|aa|raha|rahi|tha|thi|the|है|हैं|हुआ|हुई)$/.test(
          nextLower
        )
      ) {
        return match;
      }
      if (/^\d+(?:\.\d+)?$/.test(prevWord) && /^\d+(?:\.\d+)?$/.test(nextWord)) {
        return nextWord;
      }
      if (/\b(?:ki\s+jagah)\b|की\s+जगह/iu.test(match)) {
        return nextWord;
      }
      return match;
    }
  );
  if (text !== beforeCorr) edits.push("resolved_self_corrections");

  // 4. Collapse stutters ("I I want" -> "I want") and clean punctuation spacing
  const beforeStutter = text;
  text = text
    .replace(/\b([\p{L}\d]+)\s+\1\b/giu, "$1")
    .replace(/\s+([,.;!?।])/g, "$1")
    .replace(/([,.;!?])([^\s\d])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  if (text !== beforeStutter) edits.push("collapsed_stutters");

  // 5. Capitalize sentence starts for Latin-script sentences
  if (/^[a-z]/.test(text)) {
    text = text.charAt(0).toUpperCase() + text.slice(1);
    edits.push("capitalized");
  }
  text = text.replace(
    /([.!?]\s+)([a-z])/g,
    (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`
  );

  // 6. Ensure terminal punctuation on multi-word sentences
  if (text.split(/\s+/).length >= 3 && !/[.!?।]$/.test(text)) {
    text += /[\u0900-\u097F]$/.test(text) ? "।" : ".";
    edits.push("added_punctuation");
  }

  return {
    clean_text: text,
    used_llm: false,
    edits_applied: edits,
  };
}

export async function cleanVoiceTranscript(
  rawText: string,
  detectedLanguage?: string,
  portal?: string
): Promise<CleanVoiceResult> {
  const base = deterministicCleanVoiceText(rawText);
  if (!base.clean_text) return base;

  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqKey}`,
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: "llama-3.1-8b-instant",
          temperature: 0,
          max_tokens: 200,
          messages: [
            {
              role: "system",
              content: `Clean spoken dictation for the ${portal || "clinic"} portal. Remove filler words/stutters, apply mid-sentence self-corrections (e.g. "Monday no wait Tuesday" -> "Tuesday"), keep exact original language (${detectedLanguage || "auto"}), preserve clinical negations, and output ONLY the cleaned text.`,
            },
            { role: "user", content: rawText },
          ],
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const out = (json.choices?.[0]?.message?.content || "").trim();
        if (out && out.length <= rawText.length * 2.2) {
          return {
            clean_text: out,
            used_llm: true,
            edits_applied: [...base.edits_applied, "groq_llm_polish"],
          };
        }
      }
    } catch {
      // fall through cleanly to deterministic result
    } finally {
      clearTimeout(timer);
    }
  }

  return base;
}
