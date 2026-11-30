/**
 * WP5: Local Self-Hosted Multilingual LLM Adapter (Zero External Egress).
 * Connects ONLY to an internal Docker sidecar via LLM_RUNTIME_URL (temperature 0).
 * Never sends patient text to external cloud APIs.
 */

export interface LocalLlmStatus {
  connected: boolean;
  label: "Connected" | "Not connected";
  modelName: string;
  externalEgressDisabled: true;
  message: string;
}

function isInternalHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "llm-sidecar" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  );
}

export function getLocalLlmStatus(): LocalLlmStatus {
  const url = process.env.LLM_RUNTIME_URL?.trim();
  const modelName = process.env.LLM_MODEL_NAME?.trim() || "local-clinical-qwen-7b";
  if (url) {
    return {
      connected: true,
      label: "Connected",
      modelName,
      externalEgressDisabled: true,
      message: `Local LLM sidecar configured at ${url}.`,
    };
  }
  return {
    connected: false,
    label: "Not connected",
    modelName: "deterministic-fallback",
    externalEgressDisabled: true,
    message:
      "Local LLM sidecar not connected. Deterministic clinical-context extraction is active.",
  };
}

export async function runLocalStructuredLlm(
  systemPrompt: string,
  userPayloadJson: string
): Promise<{ ok: boolean; rawJson: string | null; modelName: string }> {
  const url = process.env.LLM_RUNTIME_URL?.trim();
  const modelName = process.env.LLM_MODEL_NAME?.trim() || "local-clinical-qwen-7b";
  if (!url) {
    return { ok: false, rawJson: null, modelName: "deterministic-fallback" };
  }

  try {
    const parsed = new URL(url);
    if (!isInternalHost(parsed.hostname)) {
      return { ok: false, rawJson: null, modelName: "blocked-egress" };
    }

    const res = await fetch(`${url.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelName,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPayloadJson },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      return { ok: false, rawJson: null, modelName };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content || null;
    return { ok: Boolean(content), rawJson: content, modelName };
  } catch {
    return { ok: false, rawJson: null, modelName };
  }
}
