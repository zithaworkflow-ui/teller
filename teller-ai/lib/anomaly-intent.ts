export type AnomalyMessage = {
  role: "user" | "assistant";
  content: string;
  file?: { name: string } | null;
  pendingAction?: {
    actions?: unknown;
  } | null;
};

export type AnomalyHistory = {
  id: string;
  title: string;
  messages: AnomalyMessage[];
};

export type ChatAnomaly = {
  code:
    | "title_placeholder"
    | "title_malformed"
    | "title_mismatch"
    | "chat_pattern"
    | "repeated_message"
    | "suspicious_filename"
    | "invalid_tool_name"
    | "model_review_error"
    | "assistant_error_reply";
  detail: string;
};

const PLACEHOLDER_TITLE = /^(?:new chat|chat|untitled|conversation|\.{2,}|…+)$/i;
const TITLE_PREFIX_NOISE = new Set([
  "about", "after", "again", "also", "and", "are", "can", "for", "from",
  "how", "into", "make", "more", "need", "please", "that", "the", "this",
  "what", "with", "you",
]);
const EXECUTABLE_EXTENSIONS = /\.(?:bat|cmd|com|exe|js|mjs|ps1|sh)$/i;
const ANOMALY_CODES: ReadonlySet<unknown> = new Set([
  "title_placeholder",
  "title_malformed",
  "title_mismatch",
  "chat_pattern",
  "repeated_message",
  "suspicious_filename",
  "invalid_tool_name",
  "model_review_error",
  "assistant_error_reply",
]);

function words(value: string) {
  return new Set(
    (value.toLocaleLowerCase().match(/[a-z0-9]{3,}/g) || [])
      .filter((word) => !TITLE_PREFIX_NOISE.has(word)),
  );
}

function hasTitleMismatch(title: string, messages: AnomalyMessage[]) {
  const prompt = messages
    .filter((message) => message.role === "user" && message.content.trim())
    .slice(0, 2)
    .map((message) => message.content)
    .join(" ");
  const promptWords = words(prompt);
  const titleWords = words(title);
  if (promptWords.size < 4 || titleWords.size === 0) return false;
  return !Array.from(titleWords).some((word) => promptWords.has(word));
}

function isValidToolName(action: unknown) {
  if (!action || typeof action !== "object" || !("toolSlug" in action)) return false;
  const toolSlug = action.toolSlug;
  return typeof toolSlug === "string" &&
    toolSlug.length <= 120 &&
    /^[a-z0-9_.-]+$/i.test(toolSlug);
}

export function analyzeChatAnomalies(history: AnomalyHistory): ChatAnomaly[] {
  const anomalies: ChatAnomaly[] = [];
  const title = history.title.trim();
  const hasUserPrompt = history.messages.some(
    (message) => message.role === "user" && message.content.trim(),
  );

  if (hasUserPrompt && (!title || PLACEHOLDER_TITLE.test(title))) {
    anomalies.push({
      code: "title_placeholder",
      detail: "The chat title is empty or generic.",
    });
  } else if (hasUserPrompt && (
    title.length > 60 ||
    /[\u0000-\u001f/\\]/.test(title) ||
    /\.[a-z0-9]{2,5}$/i.test(title)
  )) {
    anomalies.push({
      code: "title_malformed",
      detail: "The chat title is unusually long or looks like a path or filename.",
    });
  } else if (hasUserPrompt && hasTitleMismatch(title, history.messages)) {
    anomalies.push({
      code: "title_mismatch",
      detail: "The title has no meaningful words in common with the first two user messages.",
    });
  }

  const seenPrompts = new Set<string>();
  for (const message of history.messages) {
    if (message.role !== "user") continue;
    const normalized = message.content.toLocaleLowerCase().replace(/[\W_]+/g, " ").trim();
    if (!normalized) continue;
    if (seenPrompts.has(normalized)) {
      anomalies.push({
        code: "repeated_message",
        detail: "A user message is repeated in this chat.",
      });
      break;
    }
    seenPrompts.add(normalized);
  }

  for (const message of history.messages) {
    if (
      message.role === "assistant" &&
      classifyAssistantErrorIntent(message.content, false) === "NO_RESPONSE"
    ) {
      anomalies.push({
        code: "assistant_error_reply",
        detail: "The assistant returned an error or failed-response message.",
      });
      break;
    }
  }

  for (const message of history.messages) {
    const filename = message.file?.name;
    if (
      typeof filename === "string" &&
      (
        !filename.trim() ||
        filename.length > 200 ||
        /[\u0000-\u001f/\\]/.test(filename) ||
        EXECUTABLE_EXTENSIONS.test(filename)
      )
    ) {
      anomalies.push({
        code: "suspicious_filename",
        detail: "An attachment has a path-like, unusually long, or executable filename.",
      });
      break;
    }
  }

  for (const message of history.messages) {
    const actions = message.pendingAction?.actions;
    const invalidToolName = message.pendingAction != null && (
      !Array.isArray(actions) || actions.some((action) => !isValidToolName(action))
    );
    if (invalidToolName) {
      anomalies.push({
        code: "invalid_tool_name",
        detail: "A pending tool action has a malformed tool name.",
      });
      break;
    }
  }

  return anomalies;
}

export function isTitleAnomaly(anomaly: ChatAnomaly) {
  return anomaly.code === "title_placeholder" ||
    anomaly.code === "title_malformed" ||
    anomaly.code === "title_mismatch";
}

export function isChatAnomaly(value: unknown): value is ChatAnomaly {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "code" in value &&
    ANOMALY_CODES.has(value.code) &&
    "detail" in value &&
    typeof value.detail === "string" &&
    value.detail.trim(),
  );
}
import { classifyAssistantErrorIntent } from "./error-intent";

