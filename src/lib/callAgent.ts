/**
 * WP4: Voice Call-Conversation Agent State Machine.
 * Shared across automated Exotel calls AND in-portal voice interviews.
 * Reuses `intakeController.ts` (zero duplicated intake logic).
 *
 * States:
 *   DISCLOSURE -> LANGUAGE -> Q1..Q7 -> READBACK -> CLOSE
 *   Terminal safety/opt-out states: EMERGENCY_ESCALATED | HUMAN_HANDOFF | OPTED_OUT
 */

import {
  VERSIONED_INTAKE_QUESTIONS_V1,
  extractTurnDetails,
  type ExtractedTurnDetails,
} from "./intakeController.ts";
import { getTranscriptionEngineStatus } from "./transcription.ts";

export type CallAgentState =
  | "DISCLOSURE"
  | "LANGUAGE"
  | "QUESTION"
  | "READBACK"
  | "CLOSE"
  | "EMERGENCY_ESCALATED"
  | "HUMAN_HANDOFF"
  | "OPTED_OUT";

export interface RecordedCallTurn {
  turnNumber: number;
  questionKey: string;
  rawText: string;
  lang: string;
  extracted: ExtractedTurnDetails;
  supersedesTurnNumber?: number;
}

export interface CallAgentSession {
  state: CallAgentState;
  language: string;
  questionIndex: number;
  silenceCount: number;
  clarifiedCurrent: boolean;
  startedAtMs: number;
  maxDurationMs: number;
  turns: RecordedCallTurn[];
  redFlagTriggered: boolean;
  redFlagReasons: string[];
  optOutCancelledJobs: boolean;
}

export interface CallAgentStepOutput {
  nextState: CallAgentState;
  prompt: string;
  notifyStaff: boolean;
  cancelPendingJobs: boolean;
  ended: boolean;
  recordedTurn?: RecordedCallTurn;
}

export function canStartVoiceInterview(): {
  voiceAllowed: boolean;
  typedFallbackAllowed: boolean;
  reason: string;
} {
  const requireWispr = process.env.INTAKE_REQUIRE_WISPR !== "false";
  const allowTyped = process.env.INTAKE_ALLOW_TYPED_FALLBACK !== "false";
  const speech = getTranscriptionEngineStatus();

  if (requireWispr && !speech.connected) {
    return {
      voiceAllowed: false,
      typedFallbackAllowed: allowTyped,
      reason: "Speech engine not connected (INTAKE_REQUIRE_WISPR=true).",
    };
  }
  return {
    voiceAllowed: true,
    typedFallbackAllowed: allowTyped,
    reason: "Local Wispr speech engine connected.",
  };
}

export function createCallAgentSession(defaultLang = "hi-IN"): CallAgentSession {
  return {
    state: "DISCLOSURE",
    language: defaultLang,
    questionIndex: 0,
    silenceCount: 0,
    clarifiedCurrent: false,
    startedAtMs: Date.now(),
    maxDurationMs: 6 * 60 * 1000, // 6 minutes max call length
    turns: [],
    redFlagTriggered: false,
    redFlagReasons: [],
    optOutCancelledJobs: false,
  };
}

export function getOpeningPrompt(clinicName = "CareClinic"): string {
  return `Hello, this is the automated clinic intake assistant for ${clinicName}. I am not a doctor. Your answers will be shared only with your doctor. Press 1 or say continue to start, press 2 for a staff callback, or press 9 to stop.`;
}

export function processCallAgentTurn(
  session: CallAgentSession,
  input: { dtmf?: string; speechText?: string; detectedLang?: string }
): CallAgentStepOutput {
  const dtmf = (input.dtmf || "").trim();
  const text = (input.speechText || "").trim();
  const lower = text.toLowerCase();

  // Enforce max 6-minute call duration
  if (Date.now() - session.startedAtMs > session.maxDurationMs) {
    session.state = "CLOSE";
    return {
      nextState: "CLOSE",
      prompt:
        "Thank you. We have recorded your answers so far. Please arrive at your slot time and the doctor will review them.",
      notifyStaff: false,
      cancelPendingJobs: false,
      ended: true,
    };
  }

  // Global opt-out anytime (DTMF 9 or "stop" / "opt out")
  if (dtmf === "9" || /\b(stop\s+calling|opt\s*out|unsubscribe)\b/i.test(lower)) {
    session.state = "OPTED_OUT";
    session.optOutCancelledJobs = true;
    return {
      nextState: "OPTED_OUT",
      prompt:
        "Understood. We have stopped this automated call and cancelled any scheduled reminders. Goodbye.",
      notifyStaff: false,
      cancelPendingJobs: true,
      ended: true,
    };
  }

  // Global human handoff (DTMF 2 in disclosure or "talk to reception/human")
  if (
    (session.state === "DISCLOSURE" && dtmf === "2") ||
    /\b(human|reception|staff\s+call|real\s+person)\b/i.test(lower)
  ) {
    session.state = "HUMAN_HANDOFF";
    return {
      nextState: "HUMAN_HANDOFF",
      prompt:
        "I am handing this over to our reception desk. A staff member will call you shortly.",
      notifyStaff: true,
      cancelPendingJobs: false,
      ended: true,
    };
  }

  // Deterministic Red-Flag Safety Check on EVERY spoken turn in EVERY language
  if (text) {
    const safety = extractTurnDetails(text, "main_concern");
    if (safety.urgentFlag) {
      session.state = "EMERGENCY_ESCALATED";
      session.redFlagTriggered = true;
      session.redFlagReasons = safety.urgentReasons;
      const turn: RecordedCallTurn = {
        turnNumber: session.turns.length + 1,
        questionKey:
          VERSIONED_INTAKE_QUESTIONS_V1[session.questionIndex]?.key ||
          "main_concern",
        rawText: text,
        lang: input.detectedLang || session.language,
        extracted: safety,
      };
      session.turns.push(turn);
      return {
        nextState: "EMERGENCY_ESCALATED",
        prompt:
          "Please seek emergency medical care or come to the clinic immediately. I am alerting our doctor and reception desk right now.",
        notifyStaff: true,
        cancelPendingJobs: false,
        ended: true,
        recordedTurn: turn,
      };
    }
  }

  // State: DISCLOSURE
  if (session.state === "DISCLOSURE") {
    if (dtmf === "1" || /\b(yes|continue|haan|ok|start)\b/i.test(lower)) {
      session.state = "LANGUAGE";
      return {
        nextState: "LANGUAGE",
        prompt: `We will continue in ${session.language}. Press 1 to keep ${session.language}, or say Hindi, English, Kannada, or Tamil.`,
        notifyStaff: false,
        cancelPendingJobs: false,
        ended: false,
      };
    }
    return {
      nextState: "DISCLOSURE",
      prompt:
        "Press 1 or say continue to begin, press 2 for a staff member, or press 9 to stop.",
      notifyStaff: false,
      cancelPendingJobs: false,
      ended: false,
    };
  }

  // State: LANGUAGE
  if (session.state === "LANGUAGE") {
    if (/hindi/i.test(lower)) session.language = "hi-IN";
    else if (/tamil/i.test(lower)) session.language = "ta-IN";
    else if (/kannada/i.test(lower)) session.language = "kn-IN";
    else if (/english/i.test(lower)) session.language = "en-IN";
    else if (input.detectedLang) session.language = input.detectedLang;

    session.state = "QUESTION";
    session.questionIndex = 0;
    return {
      nextState: "QUESTION",
      prompt: VERSIONED_INTAKE_QUESTIONS_V1[0].prompt,
      notifyStaff: false,
      cancelPendingJobs: false,
      ended: false,
    };
  }

  // State: QUESTION (Q1..Q7)
  if (session.state === "QUESTION") {
    const q = VERSIONED_INTAKE_QUESTIONS_V1[session.questionIndex];

    // Repeat / slow down handling
    if (/\b(repeat|again|slow\s+down|samajh\s+nahi)\b/i.test(lower)) {
      return {
        nextState: "QUESTION",
        prompt: `Sure, slowly: ${q.prompt}`,
        notifyStaff: false,
        cancelPendingJobs: false,
        ended: false,
      };
    }

    // Silence handling: reprompt twice, then skip as Not answered
    if (!text) {
      session.silenceCount += 1;
      if (session.silenceCount <= 2) {
        return {
          nextState: "QUESTION",
          prompt: `I didn't hear you. ${q.prompt}`,
          notifyStaff: false,
          cancelPendingJobs: false,
          ended: false,
        };
      }
      session.silenceCount = 0;
      session.clarifiedCurrent = false;
      session.questionIndex += 1;
      return advanceOrReadback(session);
    }

    session.silenceCount = 0;

    // Explicit "I don't know" -> skip without guessing
    if (/\b(i\s+don'?t\s+know|pata\s+nahi|not\s+sure|skip)\b/i.test(lower)) {
      session.clarifiedCurrent = false;
      session.questionIndex += 1;
      return advanceOrReadback(session);
    }

    // Check if this is a correction to a previous turn
    const isCorrection = /\b(actually|sorry|no,\s*left|no,\s*right|nahi)\b/i.test(lower);
    const prevTurnForKey = [...session.turns]
      .reverse()
      .find((t) => t.questionKey === q.key);

    const extracted = extractTurnDetails(text, q.key);
    const turn: RecordedCallTurn = {
      turnNumber: session.turns.length + 1,
      questionKey: q.key,
      rawText: text,
      lang: input.detectedLang || session.language,
      extracted,
      ...(isCorrection && prevTurnForKey
        ? { supersedesTurnNumber: prevTurnForKey.turnNumber }
        : {}),
    };
    session.turns.push(turn);

    // At most ONE clarifying follow-up if main_concern is too vague (< 2 words)
    if (
      q.key === "main_concern" &&
      text.split(/\s+/).length < 2 &&
      !session.clarifiedCurrent
    ) {
      session.clarifiedCurrent = true;
      return {
        nextState: "QUESTION",
        prompt: "Could you share a little more detail, such as which side or how long?",
        notifyStaff: false,
        cancelPendingJobs: false,
        ended: false,
        recordedTurn: turn,
      };
    }

    session.clarifiedCurrent = false;
    session.questionIndex += 1;
    const stepOut = advanceOrReadback(session);
    return { ...stepOut, recordedTurn: turn };
  }

  // State: READBACK
  if (session.state === "READBACK") {
    if (dtmf === "1" || /\b(yes|correct|haan|sahi|ok)\b/i.test(lower)) {
      session.state = "CLOSE";
      return {
        nextState: "CLOSE",
        prompt:
          "Thank you. Your summary is saved for the doctor. Please arrive at your slot or token time.",
        notifyStaff: false,
        cancelPendingJobs: false,
        ended: true,
      };
    }
    // Correction during readback: record linked correction turn and re-confirm
    const lastTurn = session.turns[session.turns.length - 1];
    const corr: RecordedCallTurn = {
      turnNumber: session.turns.length + 1,
      questionKey: lastTurn?.questionKey || "main_concern",
      rawText: text || "Patient requested correction",
      lang: session.language,
      extracted: extractTurnDetails(text, lastTurn?.questionKey || "main_concern"),
      supersedesTurnNumber: lastTurn?.turnNumber,
    };
    session.turns.push(corr);
    return {
      nextState: "READBACK",
      prompt: `Updated: "${corr.rawText}". Say yes or press 1 to confirm.`,
      notifyStaff: false,
      cancelPendingJobs: false,
      ended: false,
      recordedTurn: corr,
    };
  }

  return {
    nextState: session.state,
    prompt: "Thank you. Goodbye.",
    notifyStaff: false,
    cancelPendingJobs: false,
    ended: true,
  };
}

function advanceOrReadback(session: CallAgentSession): CallAgentStepOutput {
  if (session.questionIndex < VERSIONED_INTAKE_QUESTIONS_V1.length) {
    return {
      nextState: "QUESTION",
      prompt: VERSIONED_INTAKE_QUESTIONS_V1[session.questionIndex].prompt,
      notifyStaff: false,
      cancelPendingJobs: false,
      ended: false,
    };
  }
  session.state = "READBACK";
  const summaryLines = session.turns
    .map((t) => `${t.questionKey}: ${t.rawText}`)
    .join("; ");
  return {
    nextState: "READBACK",
    prompt: `Quick summary: ${summaryLines || "No symptoms recorded"}. Say yes or press 1 to confirm, or tell me what to fix.`,
    notifyStaff: false,
    cancelPendingJobs: false,
    ended: false,
  };
}
